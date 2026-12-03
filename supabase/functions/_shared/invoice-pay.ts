// What orlandoeventvenue.org/pay/INV-xxxx does for one visit (ClickUp 1dfqjx6wgtn).
// Pure: no Deno/Stripe imports, so the edge tests drive it directly.

export type PayState =
  | "redirect" // send the browser to `url` (Stripe)
  | "paid"
  | "void"
  | "not_found"
  | "processing" // Stripe has the payment; the webhook has not posted it yet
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
