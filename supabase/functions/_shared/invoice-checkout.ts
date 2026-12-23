// One Stripe Checkout session for a standalone invoice (ClickUp 1dfqjx6wgtn).
//
// Used by create-invoice (when the invoice is sent) and by pay-invoice (each
// time the customer opens orlandoeventvenue.org/pay/INV-xxxx and the stored
// session is gone). Both must charge exactly the same way, so the session is
// built in one place: same fee, same line items, same 80/20 split.
//
// A Checkout session lives at most 24 hours (Stripe limit). The emailed link
// is the permanent /pay page, never the session URL, so the email never dies.
import Stripe from "https://esm.sh/stripe@14.21.0?target=deno";
import { feeForCheckout, type CardKind, type PayMethod } from "./invoice-pay.ts";

export interface InvoiceLineItem {
  label: string;
  amount: number;
}

/** The invoices columns this module reads. */
export interface InvoiceForCheckout {
  id: string;
  invoice_number: string;
  title: string;
  description: string | null;
  amount: number | string;
  subtotal?: number | string | null;
  discount_amount?: number | string | null;
  discount_type?: string | null;
  discount_value?: number | string | null;
  line_items?: InvoiceLineItem[] | null;
  customer_email: string | null;
  customer_name?: string | null;
}

export interface InvoiceCheckout {
  session: Stripe.Checkout.Session;
  /** card or us_bank_account: the only method this session accepts. */
  method: PayMethod;
  /** The card % used (for invoices.card_fee_pct), even when this session is ACH. */
  cardFeePct: number;
  FEE_PCT: number;
  FEE_LABEL: string;
  invoiceAmountCents: number;
  feeCents: number;
  totalWithFeeCents: number;
}

/** Stripe refuses charges under $0.50. */
export const STRIPE_MIN_CENTS = 50;

/** The permanent customer link for an invoice. */
export function invoicePayUrl(origin: string, invoiceNumber: string): string {
  return `${origin.replace(/\/+$/, "")}/pay/${encodeURIComponent(invoiceNumber)}`;
}

// deno-lint-ignore no-explicit-any
type Db = any;

/** Active processing fee % from venue_pricing (3.5 if the row is unreadable, as before). */
export async function loadFeePct(supabase: Db): Promise<number> {
  const { data: feeRow, error: feeError } = await supabase
    .from("venue_pricing")
    .select("price")
    .eq("item_key", "processing_fee")
    .eq("is_active", true)
    .single();
  if (feeError) console.error("Failed to fetch processing fee from venue_pricing:", feeError);
  return Number(feeRow?.price ?? 3.5);
}

/**
 * Creates (does not store) a Checkout session for the invoice. The caller
 * persists it through an RPC that re-checks the invoice under a row lock and
 * must expire the session if the RPC refuses.
 */
export async function createInvoiceCheckout(
  stripe: Stripe,
  supabase: Db,
  invoice: InvoiceForCheckout,
  origin: string,
  /**
   * pay-invoice passes the % stored when the invoice was sent, so a later
   * change in venue_pricing never changes what the customer was told.
   */
  storedFeePct?: number | null,
  /** card (default, every invoice before ClickUp 1dfqjx6y59h) or us_bank_account (ACH). */
  method: PayMethod = "card",
  /** Invoices with an agreed card fee: which kind of card this session is for. Debit = no fee. */
  cardKind: CardKind | null = null,
): Promise<InvoiceCheckout> {
  // Recipient always comes from the invoice row, never from a caller.
  const customer_email = String(invoice.customer_email ?? "").trim().toLowerCase();
  if (!customer_email || !customer_email.includes("@")) {
    throw new Error("Invoice has no valid customer email");
  }
  const customer_name = invoice.customer_name || undefined;

  const customers = await stripe.customers.list({ email: customer_email, limit: 1 });
  let customerId: string;
  if (customers.data.length > 0) {
    customerId = customers.data[0].id;
  } else {
    const newCustomer = await stripe.customers.create({ email: customer_email, name: customer_name });
    customerId = newCustomer.id;
  }

  const connectedAccountId = Deno.env.get("STRIPE_CONNECTED_ACCOUNT_ID");

  const cardFeePct =
    storedFeePct != null && Number.isFinite(Number(storedFeePct)) && Number(storedFeePct) >= 0
      ? Number(storedFeePct)
      : await loadFeePct(supabase);

  const invoiceAmountCents = Math.round(Number(invoice.amount) * 100);
  if (invoiceAmountCents < STRIPE_MIN_CENTS) {
    throw new Error("Invoice total must be at least $0.50 to be charged");
  }
  // Card: the card % (3.75%). ACH: 1%. Never a card fee on ACH.
  const fee = feeForCheckout(method, invoiceAmountCents, cardFeePct, cardKind);
  const FEE_PCT = fee.feePct;
  const FEE_LABEL = fee.label;
  const feeCents = fee.feeCents;
  const totalWithFeeCents = invoiceAmountCents + feeCents;

  console.log(`Invoice fee: method=${method}, base=${invoiceAmountCents}c, fee=${feeCents}c (${FEE_PCT}%), total=${totalWithFeeCents}c`);

  // invoice.amount is already the NET owed (subtotal minus discount).
  const discountAmount = Number(invoice.discount_amount ?? 0);
  const hasDiscount = discountAmount > 0;
  const rawLineItems: InvoiceLineItem[] | null | undefined = invoice.line_items;
  let stripeLineItems: Stripe.Checkout.SessionCreateParams.LineItem[];

  if (hasDiscount) {
    // Stripe rejects negative unit_amount: collapse to one line at the net
    // amount so the charge matches invoice.amount with no rounding drift.
    const discountNote =
      invoice.discount_type === "percent" && invoice.discount_value != null
        ? `${Number(invoice.discount_value)}% discount applied`
        : `$${discountAmount.toFixed(2)} discount applied`;
    stripeLineItems = [
      {
        price_data: {
          currency: "usd",
          product_data: {
            name: `${invoice.title} (${discountNote})`,
            description: invoice.description || undefined,
          },
          unit_amount: invoiceAmountCents,
        },
        quantity: 1,
      },
    ];
  } else if (rawLineItems && Array.isArray(rawLineItems) && rawLineItems.length > 0) {
    stripeLineItems = rawLineItems.map((item: InvoiceLineItem) => ({
      price_data: {
        currency: "usd",
        product_data: { name: item.label },
        unit_amount: Math.round(Number(item.amount) * 100),
      },
      quantity: 1,
    }));
  } else {
    stripeLineItems = [
      {
        price_data: {
          currency: "usd",
          product_data: {
            name: invoice.title,
            description: invoice.description || undefined,
          },
          unit_amount: invoiceAmountCents,
        },
        quantity: 1,
      },
    ];
  }

  if (feeCents > 0) {
    stripeLineItems.push({
      price_data: {
        currency: "usd",
        product_data: { name: FEE_LABEL },
        unit_amount: feeCents,
      },
      quantity: 1,
    });
  }

  const metadata = {
    invoice_id: invoice.id,
    payment_type: "standalone_invoice",
    invoice_number: invoice.invoice_number,
    pay_method: method,
    // The % this session charges, so the receipt names it even after the rate changes.
    fee_pct: String(FEE_PCT),
    ...(cardKind ? { card_kind: cardKind } : {}),
  };

  const session = await stripe.checkout.sessions.create({
    customer: customerId,
    // Exactly one method per session, so the fee line always matches it.
    payment_method_types: [method],
    ...(method === "us_bank_account"
      ? {
        payment_method_options: {
          us_bank_account: {
            // Instant bank login (Financial Connections); falls back to
            // micro-deposits for banks without it.
            verification_method: "automatic",
            financial_connections: { permissions: ["payment_method"] },
          },
        },
      }
      : {}),
    line_items: stripeLineItems,
    mode: "payment",
    // method=ach lets the thank-you page say "processing" instead of "paid".
    success_url: `${origin}/invoice-paid?session_id={CHECKOUT_SESSION_ID}&invoice_id=${invoice.id}${method === "us_bank_account" ? "&method=ach" : ""}`,
    // Back from Stripe without paying: the /pay page sends them to a fresh
    // checkout, so "try again" always works.
    cancel_url: `${origin}/invoice-cancelled?invoice_id=${invoice.id}&invoice=${encodeURIComponent(invoice.invoice_number)}`,
    metadata,
    // metadata on the intent too: a late ACH failure on the intent maps back
    // to the invoice. Same 80/20 split for card and ACH (on ACH Stripe moves
    // the 20% only once the debit succeeds).
    payment_intent_data: {
      metadata,
      ...(connectedAccountId ? {
        transfer_data: {
          destination: connectedAccountId,
          amount: Math.round(totalWithFeeCents * 0.20),
        },
      } : {}),
    },
  });

  console.log("Stripe checkout session created:", session.id, method);
  return { session, method, cardFeePct, FEE_PCT, FEE_LABEL, invoiceAmountCents, feeCents, totalWithFeeCents };
}

export type CloseResult = "closed" | "paid" | "error";

/**
 * Closes a Checkout session before a new link replaces it, so two links are
 * never payable at once. "paid" = Stripe already took the money (the webhook
 * posts it): open nothing new.
 */
export async function closeCheckoutSession(stripe: Stripe, sessionId: string): Promise<CloseResult> {
  let s: Stripe.Checkout.Session;
  try {
    s = await stripe.checkout.sessions.retrieve(sessionId);
  } catch (e) {
    const code = (e as { code?: string; statusCode?: number });
    if (code?.code === "resource_missing" || code?.statusCode === 404) return "closed";
    console.error("[invoice-checkout] could not read session", sessionId, e);
    return "error";
  }
  if (s.status === "complete" || s.payment_status === "paid") return "paid";
  if (s.status !== "open") return "closed";
  try {
    await stripe.checkout.sessions.expire(sessionId);
    return "closed";
  } catch (e) {
    const again = await stripe.checkout.sessions.retrieve(sessionId).catch(() => null);
    if (again && (again.status === "complete" || again.payment_status === "paid")) return "paid";
    if (again && again.status === "expired") return "closed";
    console.error("[invoice-checkout] could not expire session", sessionId, e);
    return "error";
  }
}

/** Same link if origin + path match (query strings like ?prefilled_email= ignored). */
export function samePaymentLink(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.origin === y.origin && x.pathname.replace(/\/+$/, "") === y.pathname.replace(/\/+$/, "");
  } catch {
    return false;
  }
}

/**
 * "error_link_off": the link was deactivated but a later step failed. The
 * caller clears invoices.payment_url so /pay falls back to a fresh Checkout
 * instead of sending the customer to a dead link.
 */
export type ManualLinkResult = CloseResult | "error_link_off";

/**
 * Shuts off a hand-made Stripe Payment Link (buy.stripe.com) used before the
 * /pay page existed (INV-DEC0ED, INV-A396E7). Order:
 *   1. expire every open checkout opened from it;
 *   2. deactivate the link (no new checkouts);
 *   3. expire any checkout opened between 1 and 2.
 * "paid" only if a completed checkout carries THIS invoice's id in metadata,
 * so an unrelated or unposted payment never blocks Void / Mark paid forever.
 */
export async function closeManualPaymentLink(
  stripe: Stripe,
  url: string,
  invoiceId: string,
): Promise<ManualLinkResult> {
  let link: Stripe.PaymentLink | undefined;
  try {
    for await (const pl of stripe.paymentLinks.list({ limit: 100 })) {
      if (samePaymentLink(pl.url, url)) {
        link = pl;
        break;
      }
    }
  } catch (e) {
    console.error("[invoice-checkout] could not list payment links", e);
    return "error";
  }
  if (!link) {
    console.error("[invoice-checkout] payment link not found in Stripe", url);
    return "error";
  }

  let paid = false;
  const sweep = async (): Promise<boolean> => {
    for await (const s of stripe.checkout.sessions.list({ payment_link: link!.id, limit: 100 })) {
      if (s.status === "complete" || s.payment_status === "paid") {
        if (s.metadata?.invoice_id === invoiceId) paid = true;
        else console.warn(`[invoice-checkout] completed checkout ${s.id} on ${link!.id} is not for invoice ${invoiceId}`);
        continue;
      }
      if (s.status === "open") {
        const r = await closeCheckoutSession(stripe, s.id);
        if (r === "paid") {
          paid = true;
          continue;
        }
        if (r === "error") return false;
      }
    }
    return true;
  };

  try {
    if (!(await sweep())) return "error";
  } catch (e) {
    console.error("[invoice-checkout] could not expire payment link checkouts", e);
    return "error";
  }
  try {
    if (link.active) await stripe.paymentLinks.update(link.id, { active: false });
  } catch (e) {
    console.error("[invoice-checkout] could not deactivate payment link", link.id, e);
    return "error";
  }
  try {
    if (!(await sweep())) return "error_link_off";
  } catch (e) {
    console.error("[invoice-checkout] could not re-check payment link checkouts", e);
    return "error_link_off";
  }
  return paid ? "paid" : "closed";
}
