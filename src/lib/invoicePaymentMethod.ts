// Card or ACH for standalone invoices (ClickUp 1dfqjx6y59h).
// Mirrors supabase/functions/_shared/invoice-pay.ts (feeForMethod, ACH_FEE_*);
// supabase/functions/_tests/invoice-ach.test.ts keeps the two in step.

export type PaymentMethodMode = "card" | "ach" | "choice";

export const PAYMENT_METHOD_MODES: PaymentMethodMode[] = ["card", "ach", "choice"];

export const PAYMENT_METHOD_LABEL: Record<PaymentMethodMode, string> = {
  card: "Card",
  ach: "Bank transfer (ACH)",
  choice: "Payer's choice (card or ACH)",
};

export const ACH_FEE_PCT = 0.8;
export const ACH_FEE_CAP = 5;

export function normalizeMode(raw: unknown): PaymentMethodMode {
  return raw === "ach" || raw === "choice" ? raw : "card";
}

// Admin sees one switch, "Turn on ACH" (Luis 2026-12-07): off = card only,
// on = the payer picks card or ACH on /pay. "ach" (ACH only) stays valid in the
// DB and the edge functions for old rows, but the admin no longer offers it.
export function isAchOn(raw: unknown): boolean {
  return normalizeMode(raw) !== "card";
}

export function modeForAchToggle(on: boolean): PaymentMethodMode {
  return on ? "choice" : "card";
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Fee in dollars for an invoice amount (net of discount). */
export function cardFee(amount: number, cardFeePct: number): number {
  return round2(amount * cardFeePct / 100);
}

export function achFee(amount: number): number {
  return Math.min(round2(amount * ACH_FEE_PCT / 100), ACH_FEE_CAP);
}
