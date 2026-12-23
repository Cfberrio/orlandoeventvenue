// Permanent invoice pay page backend (ClickUp 1dfqjx6wgtn, approved by Luis 2026-12-03).
//
// orlandoeventvenue.org/pay/INV-xxxx calls this with the invoice number. It
// answers where to send the browser:
//   - the invoice's open Stripe Checkout session, if it has >15 min left;
//   - otherwise a NEW session (same fee and 80/20 split as create-invoice),
//     stored through swap_invoice_checkout_session under a row lock;
//   - the hand-made Stripe Payment Link, for invoices fixed that way before
//     this page existed (never a second, parallel link);
//   - or a state (paid / void / not_found / processing / busy) for the page;
//   - "choose" with the methods allowed, when the invoice lets the payer pick
//     card or ACH and the visit has not picked yet (ClickUp 1dfqjx6y59h).
//
// Public on purpose (verify_jwt = false): the customer has no login. It takes
// only an invoice number and a method, never an email or amount, reveals no
// invoice data in its answer, and only ever charges the stored amount to the
// stored customer. A method the invoice does not allow is ignored.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14.21.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { getFrontendUrl } from "../_shared/config.ts";
import { createInvoiceCheckout, invoicePayUrl } from "../_shared/invoice-checkout.ts";
import {
  effectiveMode,
  agreedCardFeePct,
  choiceCardKind,
  choiceMethod,
  choicesForInvoice,
  normalizeInvoiceNumber,
  preflight,
  resolvePayChoice,
  sessionDecisionForMethod,
  type PayState,
  type SessionSnapshot,
} from "../_shared/invoice-pay.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (state: PayState, extra: Record<string, unknown> = {}, status = 200) =>
  new Response(JSON.stringify({ state, ...extra }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const INVOICE_COLUMNS =
  "id, invoice_number, title, description, amount, subtotal, discount_type, discount_value, discount_amount, line_items, customer_email, customer_name, processing_fee_pct, card_fee_pct, agreed_card_fee_pct, payment_method_mode, payment_status, paid_at, payment_url, stripe_session_id, recurring_template_only, admin_action_claimed_at";

function snapshot(s: Stripe.Checkout.Session): SessionSnapshot & { payment_method_types: string[]; card_kind: string | null } {
  return {
    status: s.status ?? null,
    payment_status: s.payment_status ?? null,
    expires_at: s.expires_at ?? null,
    url: s.url ?? null,
    payment_method_types: s.payment_method_types ?? [],
    card_kind: s.metadata?.card_kind ?? null,
  };
}

/**
 * The card % the customer was told when the invoice was emailed. card_fee_pct
 * is written at send time; older rows only have processing_fee_pct, which was
 * always the card % (every session before ACH was card). Never-sent rows hold
 * the column default, so they use the current rate (null).
 */
function storedCardFeePct(inv: { agreed_card_fee_pct?: number | null; card_fee_pct?: number | null; processing_fee_pct?: number | null; stripe_session_id?: string | null }): number | null {
  const agreed = agreedCardFeePct(inv.agreed_card_fee_pct);
  if (agreed != null) return agreed;
  if (inv.card_fee_pct != null) return Number(inv.card_fee_pct);
  return inv.stripe_session_id ? (inv.processing_fee_pct ?? null) : null;
}

/**
 * Closes a session this visit created but could not store. Retried because a
 * session left open is payable for 24h alongside the stored one.
 */
async function expireUntracked(stripe: Stripe, sessionId: string): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await stripe.checkout.sessions.expire(sessionId);
      return;
    } catch (e) {
      const s = await stripe.checkout.sessions.retrieve(sessionId).catch(() => null);
      if (s && s.status !== "open") return; // already closed (or paid: the webhook posts it)
      if (attempt === 3) {
        console.error(`[pay-invoice] CRITICAL: could not expire untracked session ${sessionId}`, e);
        return;
      }
      await new Promise((r) => setTimeout(r, 300 * attempt));
    }
  }
}

function isMissingResource(e: unknown): boolean {
  return (e as { code?: string; statusCode?: number })?.code === "resource_missing" ||
    (e as { statusCode?: number })?.statusCode === 404;
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return reply("error", { error: "POST only" }, 405);

  try {
    const body = await req.json().catch(() => ({}));
    const invoiceNumber = normalizeInvoiceNumber((body as { invoice_number?: unknown }).invoice_number);
    const requestedMethod = (body as { method?: unknown }).method;
    if (!invoiceNumber) return reply("not_found");

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const { data: invoice, error: readError } = await supabase
      .from("invoices")
      .select(INVOICE_COLUMNS)
      .eq("invoice_number", invoiceNumber)
      .maybeSingle();
    if (readError) {
      console.error("[pay-invoice] read failed", invoiceNumber, readError);
      return reply("error", {}, 500);
    }

    const pre = preflight(invoice, Date.now());
    if (pre.kind === "stop") {
      if (pre.state === "error") console.error("[pay-invoice] unexpected status", invoiceNumber, invoice?.payment_status);
      return reply(pre.state);
    }
    if (pre.kind === "manual_link") {
      console.log(`[pay-invoice] ${invoiceNumber} → manual payment link`);
      return reply("redirect", { url: pre.url });
    }

    // Card, ACH, or the payer's pick. null = choice invoice, nothing picked yet.
    // Card only until INVOICE_ACH_ENABLED=true (see effectiveMode).
    const mode = effectiveMode(invoice!.payment_method_mode, Deno.env.get("INVOICE_ACH_ENABLED") === "true");
    // An agreed fee (lease) adds "debit": no fee, its own session.
    const agreedPct = agreedCardFeePct(invoice!.agreed_card_fee_pct);
    const choice = resolvePayChoice(mode, agreedPct, requestedMethod);
    if (!choice) {
      return reply("choose", {
        methods: choicesForInvoice(mode, agreedPct),
        ...(agreedPct != null ? { credit_fee_pct: agreedPct } : {}),
      });
    }
    const method = choiceMethod(choice);
    const cardKind = choiceCardKind(choice, agreedPct);

    const stripeKey = Deno.env.get("Stripe_Secret_Key");
    if (!stripeKey) {
      console.error("[pay-invoice] Stripe secret key not configured");
      return reply("error", {}, 500);
    }
    const stripe = new Stripe(stripeKey, { apiVersion: "2023-10-16" });

    // 1. The session the invoice is on now: reuse it, or close it first.
    const currentSessionId: string | null = invoice!.stripe_session_id ?? null;
    if (currentSessionId) {
      let current: Stripe.Checkout.Session | null = null;
      try {
        current = await stripe.checkout.sessions.retrieve(currentSessionId);
      } catch (e) {
        if (!isMissingResource(e)) {
          console.error("[pay-invoice] could not read session", currentSessionId, e);
          return reply("error", {}, 502);
        }
      }
      // An open session for the other method (payer switched card ↔ ACH, or
      // the office changed the method) is closed and replaced.
      const decision = sessionDecisionForMethod(current ? snapshot(current) : null, method, Date.now(), cardKind);
      if (decision === "processing") return reply("processing");
      if (decision === "reuse") {
        console.log(`[pay-invoice] ${invoiceNumber} → reuse ${currentSessionId}`);
        return reply("redirect", { url: current!.url });
      }
      if (decision === "expire_then_new") {
        // Close the old link before opening a new one, so two links are never
        // payable at once. If it was paid in the meantime, the expire fails and
        // Stripe now shows it complete: report processing, open nothing.
        try {
          await stripe.checkout.sessions.expire(currentSessionId);
        } catch (e) {
          const again = await stripe.checkout.sessions.retrieve(currentSessionId).catch(() => null);
          const status = again?.status;
          if (again && (status === "complete" || again.payment_status === "paid")) return reply("processing");
          if (status !== "expired") {
            console.error("[pay-invoice] could not close old session", currentSessionId, e);
            return reply("error", {}, 502);
          }
          // Already expired (another visit closed it): carry on.
        }
      }
    }

    // 2. A new session, stored only if the invoice is still what we read.
    const origin = getFrontendUrl();
    let checkout;
    try {
      // The % the customer was emailed: stored once create-invoice saved a
      // session. Never-sent rows still hold the column default, so use the
      // current rate for those.
      checkout = await createInvoiceCheckout(
        stripe,
        supabase,
        invoice!,
        origin,
        storedCardFeePct(invoice!),
        method,
        cardKind,
      );
    } catch (e) {
      console.error("[pay-invoice] could not create session", invoiceNumber, e);
      return reply("error", {}, 502);
    }
    const { session, FEE_PCT, feeCents, totalWithFeeCents, cardFeePct } = checkout;

    const { data: stored, error: storeError } = await supabase.rpc("swap_invoice_checkout_session", {
      p_invoice_id: invoice!.id,
      p_expected_session: currentSessionId,
      p_session_id: session.id,
      p_pay_url: invoicePayUrl(origin, invoiceNumber),
      p_fee_pct: FEE_PCT,
      p_fee: feeCents / 100,
      p_total: totalWithFeeCents / 100,
      // Kept only if none is stored yet: the card % the email promised wins.
      p_card_fee_pct: cardFeePct,
    });

    if (storeError || stored !== true) {
      // Not stored = untracked live link. Close it, then tell the page what
      // happened (paid / voided / another visit won the race).
      console.warn("[pay-invoice] session not stored; expiring it", session.id, storeError ?? "state changed");
      await expireUntracked(stripe, session.id);
      if (storeError) return reply("error", {}, 500);
      const { data: now, error: rereadError } = await supabase
        .from("invoices")
        .select(INVOICE_COLUMNS)
        .eq("id", invoice!.id)
        .maybeSingle();
      if (rereadError) {
        console.error("[pay-invoice] re-read failed", invoiceNumber, rereadError);
        return reply("error", {}, 500);
      }
      const after = preflight(now, Date.now());
      if (after.kind === "stop") return reply(after.state);
      if (after.kind === "manual_link") return reply("redirect", { url: after.url });
      // Another visit stored its session first: send this visitor there.
      if (now?.stripe_session_id) {
        const winner = await stripe.checkout.sessions.retrieve(now.stripe_session_id).catch(() => null);
        if (winner && sessionDecisionForMethod(snapshot(winner), method, Date.now(), cardKind) === "reuse") {
          return reply("redirect", { url: winner.url });
        }
      }
      return reply("busy");
    }

    console.log(`[pay-invoice] ${invoiceNumber} → new ${method} session ${session.id}`);
    return reply("redirect", { url: session.url });
  } catch (e) {
    console.error("[pay-invoice]", e);
    return reply("error", {}, 500);
  }
});
