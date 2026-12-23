// What orlandoeventvenue.org/pay/INV-xxxx does for one visit (ClickUp 1dfqjx6wgtn).
// Pure: no Deno/Stripe imports, so the edge tests drive it directly.

export type PayState =
  | "redirect" // send the browser to `url` (Stripe)
  | "paid"
  | "void"
  | "not_found"
  | "processing" // Stripe has the payment (or an ACH debit is in flight); not confirmed yet
  | "choose" // choice-mode invoice: the payer picks card or ACH first
  | "busy" // the office is changing this invoice right now
  | "error";

/** Invoice numbers: INV-3F6C01 (current) and INV-20260225-0001 (first format). */
export const INVOICE_NUMBER_RE = /^INV-[A-Z0-9]{4,12}(?:-[A-Z0-9]{1,8})?$/;

export function normalizeInvoiceNumber(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  try {
    value = decodeURIComponent(value);
  } catch {
    return null;
  }
  value = value.trim().toUpperCase();
  return INVOICE_NUMBER_RE.test(value) ? value : null;
}

/**
 * Invoices fixed by hand before this page existed carry a Stripe Payment Link
 * (buy.stripe.com, never expires, one payment). The page sends the customer to
 * that link instead of opening a second, parallel checkout that could be paid
 * twice.
 */
export function isManualPaymentLink(url: string | null | undefined): boolean {
  return typeof url === "string" && /^https:\/\/buy\.stripe\.com\//.test(url);
}

export interface PayInvoiceRow {
  payment_status: string | null;
  paid_at: string | null;
  payment_url: string | null;
  stripe_session_id: string | null;
  recurring_template_only: boolean | null;
  admin_action_claimed_at: string | null;
}

/** manage-invoice treats a claim older than this as abandoned. */
export const ADMIN_CLAIM_TTL_MS = 2 * 60 * 1000;

export type Preflight =
  | { kind: "stop"; state: Exclude<PayState, "redirect"> }
  | { kind: "manual_link"; url: string }
  | { kind: "checkout" };

export function preflight(row: PayInvoiceRow | null, nowMs: number): Preflight {
  // A recurring template is a schedule, not a bill: it has nothing to pay.
  if (!row || row.recurring_template_only) return { kind: "stop", state: "not_found" };
  if (row.paid_at || row.payment_status === "paid") return { kind: "stop", state: "paid" };
  if (row.payment_status === "void") return { kind: "stop", state: "void" };
  // ACH debit started; the bank has not confirmed yet. Nothing to pay again.
  if (row.payment_status === "processing") return { kind: "stop", state: "processing" };
  if (row.payment_status !== "pending" && row.payment_status !== "expired") {
    return { kind: "stop", state: "error" };
  }
  if (row.admin_action_claimed_at) {
    const claimedAt = Date.parse(row.admin_action_claimed_at);
    if (Number.isFinite(claimedAt) && nowMs - claimedAt < ADMIN_CLAIM_TTL_MS) {
      return { kind: "stop", state: "busy" };
    }
  }
  if (isManualPaymentLink(row.payment_url)) return { kind: "manual_link", url: row.payment_url! };
  return { kind: "checkout" };
}

/** An open session is reused only if the customer has time to finish paying. */
export const REUSE_MIN_REMAINING_MS = 15 * 60 * 1000;

export interface SessionSnapshot {
  status: string | null; // open | complete | expired
  payment_status: string | null; // paid | unpaid | no_payment_required
  expires_at: number | null; // unix seconds
  url: string | null;
}

export type SessionDecision = "processing" | "reuse" | "expire_then_new" | "new";

export function sessionDecision(s: SessionSnapshot | null, nowMs: number): SessionDecision {
  if (!s) return "new";
  if (s.status === "complete" || s.payment_status === "paid") return "processing";
  if (s.status === "open") {
    const remaining = s.expires_at != null ? s.expires_at * 1000 - nowMs : 0;
    if (s.url && remaining > REUSE_MIN_REMAINING_MS) return "reuse";
    return "expire_then_new";
  }
  return "new";
}

// ---------------------------------------------------------------------------
// Card or ACH (ClickUp 1dfqjx6y59h, Luis 2026-12-04).
//
// Each invoice carries payment_method_mode, set by the office:
//   card   = card only (every invoice before this change; still the default)
//   ach    = US bank account (ACH) only
//   choice = the /pay page lets the payer pick card or ACH
// The payer's choice happens on OUR page, not inside Stripe Checkout: the fee
// line differs by method and a Checkout session's line items are fixed before
// the payer picks a method, so one session per method is the only way the fee
// matches the method actually used.

export type PaymentMethodMode = "card" | "ach" | "choice";
/** Stripe's names, as they appear in session.payment_method_types. */
export type PayMethod = "card" | "us_bank_account";

export function normalizeMode(raw: unknown): PaymentMethodMode {
  return raw === "ach" || raw === "choice" ? raw : "card";
}

/**
 * ACH ships dark: until INVOICE_ACH_ENABLED=true is set (after the new
 * stripe-webhook is live AND subscribed to the async events), every invoice
 * charges by card. The deployed webhook before this change marked any
 * completed checkout paid, which for ACH means a receipt before the money.
 */
export function effectiveMode(mode: unknown, achEnabled: boolean): PaymentMethodMode {
  return achEnabled ? normalizeMode(mode) : "card";
}

export function methodsForMode(mode: unknown): PayMethod[] {
  const m = normalizeMode(mode);
  if (m === "ach") return ["us_bank_account"];
  if (m === "choice") return ["card", "us_bank_account"];
  return ["card"];
}

/** The method a non-choice invoice always uses; for choice, the one the email links first. */
export function defaultMethodForMode(mode: unknown): PayMethod {
  return normalizeMode(mode) === "ach" ? "us_bank_account" : "card";
}

export function parsePayMethod(raw: unknown): PayMethod | null {
  if (raw === "card") return "card";
  if (raw === "ach" || raw === "us_bank_account") return "us_bank_account";
  return null;
}

/**
 * Which method this visit charges with. null = the payer must pick first
 * (choice mode, nothing picked). A method the invoice does not allow is ignored
 * in favour of the invoice's own method, so a crafted request can never turn a
 * card invoice into a cheaper ACH one.
 */
export function resolvePayMethod(mode: unknown, requested: unknown): PayMethod | null {
  const allowed = methodsForMode(mode);
  const want = parsePayMethod(requested);
  if (allowed.length === 1) return allowed[0];
  return want && allowed.includes(want) ? want : null;
}

/**
 * ACH fee the payer covers: a flat 1% of the invoice, no cap (Luis 2026-12-07,
 * cap dropped by Cristian 2026-12-08). Stripe charges OEV 0.8% max $5.
 */
export const ACH_FEE_PCT = 1;

export interface MethodFee {
  method: PayMethod;
  feePct: number;
  feeCents: number;
  label: string;
}

/**
 * The fee line for one method. Card: the invoice's card % (3.75% today, from
 * venue_pricing). ACH: 1% of the invoice amount, no cap.
 */
export function achFeeLabel(pct: number): string {
  return `Bank Transfer Fee (${pct}%)`;
}

export function feeForMethod(method: PayMethod, invoiceAmountCents: number, cardFeePct: number): MethodFee {
  if (method === "us_bank_account") {
    const feeCents = Math.round(invoiceAmountCents * ACH_FEE_PCT / 100);
    return { method, feePct: ACH_FEE_PCT, feeCents, label: achFeeLabel(ACH_FEE_PCT) };
  }
  const feeCents = Math.round(invoiceAmountCents * cardFeePct / 100);
  return { method, feePct: cardFeePct, feeCents, label: `Processing Fee (${cardFeePct}%)` };
}

// ---------------------------------------------------------------------------
// Agreed card fee (ClickUp 1dfqjx71jf7, D&R lease 6.9): invoices with
// agreed_card_fee_pct charge that % on credit cards and nothing on debit.
// Stripe fixes the fee line before it knows the card, so the payer says which
// one on /pay and each kind gets its own session (metadata.card_kind). The
// webhook tells the office when the card used was not the kind picked.
// ---------------------------------------------------------------------------

/** What the payer picks on /pay. "debit" is a card session with no fee. */
export type PayChoice = PayMethod | "debit";
export type CardKind = "credit" | "debit";

/** The agreed credit card %, or null when the invoice uses the normal card fee. */
export function agreedCardFeePct(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function choicesForInvoice(mode: unknown, agreedPct: number | null): PayChoice[] {
  const methods = methodsForMode(mode);
  return agreedPct == null ? methods : methods.flatMap((m): PayChoice[] => (m === "card" ? ["card", "debit"] : [m]));
}

/** Like resolvePayMethod, plus "debit" on invoices that have an agreed fee. */
export function resolvePayChoice(mode: unknown, agreedPct: number | null, requested: unknown): PayChoice | null {
  if (agreedPct == null) return resolvePayMethod(mode, requested);
  const allowed = choicesForInvoice(mode, agreedPct);
  const want: PayChoice | null = requested === "debit" ? "debit" : parsePayMethod(requested);
  if (allowed.length === 1) return allowed[0];
  return want && allowed.includes(want) ? want : null;
}

export function choiceMethod(choice: PayChoice): PayMethod {
  return choice === "debit" ? "card" : choice;
}

/** null = the session does not separate credit from debit (every other invoice, and ACH). */
export function choiceCardKind(choice: PayChoice, agreedPct: number | null): CardKind | null {
  if (agreedPct == null || choice === "us_bank_account") return null;
  return choice === "debit" ? "debit" : "credit";
}

/** The fee for one session. Debit on an agreed-fee invoice: none. */
export function feeForCheckout(
  method: PayMethod,
  invoiceAmountCents: number,
  cardFeePct: number,
  cardKind: CardKind | null,
): MethodFee {
  if (method === "card" && cardKind === "debit") {
    return { method, feePct: 0, feeCents: 0, label: "Debit card (no fee)" };
  }
  return feeForMethod(method, invoiceAmountCents, cardFeePct);
}

/** Why the office must look at a card payment, or null when the card matches the pick. */
export function cardKindMismatch(kind: unknown, funding: unknown): "credit_paid_as_debit" | "debit_paid_as_credit" | null {
  if (kind === "debit" && funding === "credit") return "credit_paid_as_debit";
  if (kind === "credit" && (funding === "debit" || funding === "prepaid")) return "debit_paid_as_credit";
  return null;
}

/** The method a stored Checkout session charges with (sessions here carry exactly one). */
export function sessionPayMethod(types: readonly string[] | null | undefined): PayMethod | null {
  if (!types || types.length !== 1) return null;
  return parsePayMethod(types[0]);
}

/**
 * Like sessionDecision, but an open session for the OTHER method is closed and
 * replaced: a payer who switched to ACH must not land on the card checkout.
 */
export function sessionDecisionForMethod(
  s: (SessionSnapshot & { payment_method_types?: readonly string[] | null; card_kind?: string | null }) | null,
  method: PayMethod,
  nowMs: number,
  /** Credit and debit sessions carry different fees: never reuse one for the other. */
  cardKind: CardKind | null = null,
): SessionDecision {
  const d = sessionDecision(s, nowMs);
  if (d === "reuse" && sessionPayMethod(s?.payment_method_types) !== method) return "expire_then_new";
  if (d === "reuse" && (s?.card_kind ?? null) !== cardKind) return "expire_then_new";
  return d;
}

// ---------------------------------------------------------------------------
// Webhook: what each Stripe event does to a standalone invoice.
//
// Card: checkout.session.completed arrives with payment_status "paid".
// ACH:  checkout.session.completed arrives with payment_status "unpaid" (bank
//       debit started); days later checkout.session.async_payment_succeeded or
//       ..._failed. Only "succeeded" means the money is ours.
// Paid means confirmed: an ACH invoice is "processing" until Stripe says so.

export type InvoiceWebhookAction =
  | "mark_paid" // send receipts
  | "mark_processing" // ACH started; no receipt yet
  | "mark_failed" // ACH failed: back to payable, office alerted
  | "ignore";

export function invoiceWebhookAction(eventType: string, sessionPaymentStatus: string | null | undefined): InvoiceWebhookAction {
  if (eventType === "checkout.session.completed") {
    if (sessionPaymentStatus === "paid" || sessionPaymentStatus === "no_payment_required") return "mark_paid";
    if (sessionPaymentStatus === "unpaid") return "mark_processing";
    return "ignore";
  }
  if (eventType === "checkout.session.async_payment_succeeded") return "mark_paid";
  // Fallback, already subscribed: an intent that succeeded is paid money.
  if (eventType === "payment_intent.succeeded") return "mark_paid";
  if (eventType === "checkout.session.async_payment_failed") return "mark_failed";
  return "ignore";
}

/**
 * "Check with Stripe" on an invoice stuck in processing: the PaymentIntent's
 * live status, turned into the event the webhook would have received. null =
 * the debit is still in flight (or waiting on micro-deposit verification), so
 * nothing changes.
 */
export function achSyncEventType(
  piStatus: string | null | undefined,
): "payment_intent.succeeded" | "payment_intent.payment_failed" | null {
  if (piStatus === "succeeded") return "payment_intent.succeeded";
  // An ACH debit that bounced returns the intent to requires_payment_method.
  if (piStatus === "requires_payment_method" || piStatus === "canceled") return "payment_intent.payment_failed";
  return null;
}
