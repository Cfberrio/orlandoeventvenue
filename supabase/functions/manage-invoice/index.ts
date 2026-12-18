// E-8 / E-9 (ClickUp 86e40ach2): void, offline mark-paid and resend for
// standalone invoices; void for add-on invoices. Admin only.
//
// Order matters: the Stripe Checkout session is closed BEFORE the row changes.
// If Stripe cannot confirm the session is closed, nothing is changed and the
// office is told, because a voided invoice with a live link can still be paid.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14.21.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { authorizeAdminOrService, supabaseAdminAuthDeps } from "../_shared/admin-auth.ts";
import {
  refuseAction,
  sessionMustBeClosed,
  stopsRecurring,
  type ActionRequest,
  type InvoiceAction,
  type InvoiceKind,
} from "../_shared/invoice-actions.ts";
import { isManualPaymentLink } from "../_shared/invoice-pay.ts";
import { closeManualPaymentLink } from "../_shared/invoice-checkout.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceKey);

    const auth = await authorizeAdminOrService(req.headers.get("Authorization"), serviceKey, supabaseAdminAuthDeps(supabase));
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const actorId = auth.via === "admin" ? auth.userId : null;

    const body = await req.json().catch(() => ({}));

    // ACH stuck in processing (ClickUp 1dfqjx6y59h): ask Stripe what really
    // happened. stripe-webhook reads the PaymentIntent and applies it through
    // the same path as a real event; nothing here sets a status by hand.
    if (body.action === "sync_ach") {
      const invoiceId = String(body.id ?? "");
      if (body.kind !== "invoice" || !invoiceId) return json({ error: "kind invoice and id are required" }, 400);
      const res = await fetch(`${supabaseUrl}/functions/v1/stripe-webhook`, {
        method: "POST",
        headers: { Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json", "x-oev-ach-sync": "1" },
        body: JSON.stringify({ invoice_id: invoiceId }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) return json({ error: out.error ?? `Stripe check failed (${res.status})` }, res.status >= 500 ? 502 : res.status);
      console.log(`[manage-invoice] sync_ach ${invoiceId} by ${actorId ?? "service"}:`, JSON.stringify(out));
      return json({ ...out, ok: true, action: "sync_ach", id: invoiceId });
    }

    const action = body.action as InvoiceAction;
    const kind = body.kind as InvoiceKind;
    const id = String(body.id ?? "");
    if (!["void", "mark_paid", "resend", "apply_deposit"].includes(action) || !["invoice", "addon"].includes(kind) || !id) {
      return json({ error: "action (void|mark_paid|resend|apply_deposit), kind (invoice|addon) and id are required" }, 400);
    }
    const request: ActionRequest = {
      action,
      kind,
      reason: body.reason ?? null,
      method: body.method ?? null,
      reference: body.reference ?? null,
    };

    const table = kind === "invoice" ? "invoices" : "booking_addon_invoices";
    const { data: row, error: readError } = await supabase.from(table).select("*").eq("id", id).maybeSingle();
    if (readError) return json({ error: `Could not read the invoice: ${readError.message}` }, 500);
    if (!row) return json({ error: "Invoice not found" }, 404);

    const refusal = refuseAction(row, request);
    if (refusal) return json({ error: refusal }, 409);

    // Pay from deposit: check the deposit covers it BEFORE closing any Stripe
    // link, so a short deposit leaves the invoice exactly as it was.
    if (action === "apply_deposit") {
      const { data: leaseRows, error: leaseError } = await supabase
        .from("leases").select("deposit_held").eq("tenant_id", row.lease_tenant_id).neq("status", "ended");
      if (leaseError) return json({ error: `Could not read the lease: ${leaseError.message}` }, 500);
      const held = Math.max(0, ...(leaseRows ?? []).map((l: { deposit_held: number | null }) => Number(l.deposit_held ?? 0)));
      if (held < Number(row.amount)) {
        return json({ error: `The deposit held ($${held.toFixed(2)}) does not cover this invoice ($${Number(row.amount).toFixed(2)}). Nothing was changed.` }, 409);
      }
    }

    // Claim the row so two actions on the same invoice cannot overlap. A claim
    // older than 2 minutes is treated as abandoned.
    const staleBefore = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const { data: claimed, error: claimError } = await supabase
      .from(table)
      .update({ admin_action_claimed_at: new Date().toISOString() })
      .eq("id", id)
      .is("paid_at", null)
      .not("payment_status", "in", "(paid,void,processing)")
      .or(`admin_action_claimed_at.is.null,admin_action_claimed_at.lt.${staleBefore}`)
      .select("id, stripe_session_id, payment_url");
    if (claimError) return json({ error: `Could not lock the invoice: ${claimError.message}` }, 500);
    if (!claimed?.length) return json({ error: "Another change to this invoice is in progress, or it was just paid. Reload the page." }, 409);
    // The session to close is the one on the row now, not the one first read.
    row.stripe_session_id = claimed[0].stripe_session_id;
    row.payment_url = claimed[0].payment_url;
    const release = async () => {
      const { error } = await supabase.from(table).update({ admin_action_claimed_at: null }).eq("id", id);
      if (error) console.error("[manage-invoice] claim not released", error);
    };
    try {

    // 0. A hand-made Stripe Payment Link (buy.stripe.com, used before the
    // permanent /pay page existed) is shut off too: deactivate it and expire
    // the checkouts opened from it. Otherwise Void leaves it payable.
    const hasManualLink = kind === "invoice" && isManualPaymentLink(row.payment_url);
    if (hasManualLink) {
      const stripeKey = Deno.env.get("Stripe_Secret_Key");
      if (!stripeKey) return json({ error: "Stripe is not configured; nothing was changed" }, 500);
      const closed = await closeManualPaymentLink(new Stripe(stripeKey, { apiVersion: "2023-10-16" }), row.payment_url, id);
      if (closed === "paid") {
        return json({ error: "Stripe shows this invoice's payment link as paid; wait for the payment to post instead of changing the invoice." }, 409);
      }
      if (closed === "error_link_off") {
        // The link is already off: drop it from the row so /pay opens a fresh
        // Checkout instead of a dead page.
        const { error: clearError } = await supabase.from("invoices").update({ payment_url: null }).eq("id", id).is("paid_at", null);
        if (clearError) console.error("[manage-invoice] could not clear dead payment link", clearError);
        return json({ error: "The Stripe payment link is off, but cleanup did not finish. Try again." }, 502);
      }
      if (closed === "error") {
        return json({ error: "Could not shut off the Stripe payment link; nothing was changed. Try again." }, 502);
      }
    }

    // 1. Close the Stripe link first.
    let sessionResult = "none";
    if (row.stripe_session_id) {
      const stripeKey = Deno.env.get("Stripe_Secret_Key");
      if (!stripeKey) return json({ error: "Stripe is not configured; nothing was changed" }, 500);
      const stripe = new Stripe(stripeKey, { apiVersion: "2023-10-16" });
      try {
        const session = await stripe.checkout.sessions.retrieve(row.stripe_session_id);
        if (session.payment_status === "paid" || session.status === "complete") {
          return json({ error: "Stripe shows this link as paid; wait for the payment to post instead of changing the invoice." }, 409);
        }
        if (sessionMustBeClosed(session.status)) {
          await stripe.checkout.sessions.expire(row.stripe_session_id);
          sessionResult = "expired";
        } else {
          sessionResult = session.status ?? "closed";
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // An expire can race a checkout that just completed: report, change nothing.
        return json({ error: `Could not close the Stripe link (${msg}); nothing was changed. Try again.` }, 502);
      }
    }

    const now = new Date().toISOString();

    // 2. Record the change, only if the invoice is still unpaid.
    if (action === "void") {
      const patch: Record<string, unknown> = {
        payment_status: "void",
        payment_url: null,
        voided_at: now,
        voided_by: actorId,
        void_reason: String(request.reason).trim(),
      };
      if (kind === "invoice" && stopsRecurring(row)) patch.recurring_active = false;
      const { data: updated, error } = await supabase
        .from(table).update(patch).eq("id", id).is("paid_at", null).neq("payment_status", "paid").select("id");
      if (error) return json({ error: `Stripe link closed but the void was not saved: ${error.message}` }, 500);
      if (!updated?.length) return json({ error: "The invoice was paid while voiding; reload the page." }, 409);
      if (kind === "addon" && row.booking_id) {
        const { error: evError } = await supabase.from("booking_events").insert({
          booking_id: row.booking_id,
          event_type: "addon_invoice_voided",
          channel: "admin",
          metadata: { addon_invoice_id: id, amount: row.total_amount, reason: patch.void_reason, recorded_by: actorId, stripe_session: sessionResult },
        });
        if (evError) console.error("[manage-invoice] booking event not recorded", evError);
      }
      return json({ ok: true, action, id, stripe_session: sessionResult, recurring_stopped: patch.recurring_active === false });
    }

    if (action === "mark_paid") {
      // R2-10 (86e40ach2): paid offline means no card was charged, so no card
      // fee. Without this, total_charged keeps the pre-filled 3.75% and Reports
      // shows a fee nobody paid.
      const { data: updated, error } = await supabase
        .from("invoices")
        .update({
          payment_status: "paid",
          paid_at: now,
          processing_fee: 0,
          total_charged: row.amount,
          payment_url: null,
          paid_offline_method: request.method,
          paid_offline_reference: String(request.reference).trim(),
        })
        .eq("id", id).is("paid_at", null).neq("payment_status", "void").select("id");
      if (error) return json({ error: `Stripe link closed but the payment was not saved: ${error.message}` }, 500);
      if (!updated?.length) return json({ error: "The invoice changed meanwhile; reload the page." }, 409);
      return json({ ok: true, action, id, stripe_session: sessionResult });
    }

    if (action === "apply_deposit") {
      // The Stripe link is closed; the RPC marks the invoice paid, lowers the
      // deposit held and opens a "top up the deposit" item, in one transaction.
      const { data: applied, error } = await supabase.rpc("apply_lease_deposit_to_invoice", {
        p_invoice: id,
        p_actor: actorId,
        p_session: row.stripe_session_id ?? null,
      });
      if (error) return json({ error: `Stripe link closed but the deposit was not applied: ${error.message}` }, 409);
      console.log(`[manage-invoice] apply_deposit ${id} by ${actorId ?? "service"}:`, JSON.stringify(applied));
      return json({ ok: true, action, id, stripe_session: sessionResult, ...(applied as Record<string, unknown>) });
    }

    // resend: the old link is closed; create-invoice issues a new link and emails it.
    if (hasManualLink) {
      // The payment link is off; clear it so create-invoice issues the /pay link.
      const { error: clearError } = await supabase.from("invoices").update({ payment_url: null }).eq("id", id).is("paid_at", null);
      if (clearError) return json({ error: `Payment link shut off, but the invoice could not be updated: ${clearError.message}. Use Resend again.` }, 500);
    }
    const res = await fetch(`${supabaseUrl}/functions/v1/create-invoice`, {
      method: "POST",
      headers: { Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ invoice_id: id }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      return json({ error: `Old link closed, but a new one could not be created: ${out.error ?? res.status}. Use Resend again.` }, 502);
    }
    return json({ ok: true, action, id, stripe_session: sessionResult, email_sent: out.email_sent === true, payment_url: out.payment_url });
    } finally {
      await release();
    }
  } catch (e) {
    console.error("[manage-invoice]", e);
    return json({ error: e instanceof Error ? e.message : "Internal error" }, 500);
  }
});
