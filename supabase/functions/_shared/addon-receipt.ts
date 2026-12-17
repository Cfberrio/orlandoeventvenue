// Add-on invoice payments (booking_addon_invoices) are paid in full, on top of
// a booking. They used to reuse the deposit email ("Payment Received
// (Deposit (50%))") and the customer got no receipt at all, although the
// /booking-confirmation?type=addon page promises one (1dfqjx70rt5, Dec 2026).
//
// Pure helpers so the lines, the fee and the copy are testable without SMTP.

export interface AddonReceiptLine {
  label: string;
  amount: number;
}

interface ChargedLine {
  label?: string | null;
  amount?: number | string | null;
}

interface AddonRevenueRow {
  description?: unknown;
  amount?: unknown;
}

const ADDON_SUFFIX = / \(Add-on, paid in full\)$/;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * What the customer bought, one line per item, before the processing fee.
 * Links since M-32 store the exact charged lines; older links only have the
 * revenue rows the webhook derived from the invoice columns.
 */
export function addonReceiptLines(
  chargedLines: ChargedLine[] | null | undefined,
  revenueRows: AddonRevenueRow[],
  invoiceTotal: number,
): AddonReceiptLine[] {
  const source: Array<{ label: string; amount: number }> = Array.isArray(chargedLines) && chargedLines.length > 0
    ? chargedLines.map((l) => ({ label: String(l.label ?? "Additional service"), amount: Number(l.amount) }))
    : revenueRows.map((r) => ({
      label: String(r.description ?? "Additional service").replace(ADDON_SUFFIX, ""),
      amount: Number(r.amount),
    }));
  const lines = source
    .filter((l) => Number.isFinite(l.amount) && l.amount > 0)
    .map((l) => ({ label: l.label, amount: round2(l.amount) }));
  if (lines.length === 0 && Number(invoiceTotal) > 0) {
    return [{ label: "Additional services", amount: round2(Number(invoiceTotal)) }];
  }
  return lines;
}

/**
 * Processing fee actually charged: the stored fee when present, else what
 * Stripe charged minus the items (never negative).
 */
export function addonFee(
  lines: AddonReceiptLine[],
  amountPaid: number,
  storedFee: number | string | null | undefined,
): number {
  if (storedFee != null && Number.isFinite(Number(storedFee))) return round2(Number(storedFee));
  const items = lines.reduce((s, l) => s + l.amount, 0);
  return Math.max(0, round2(amountPaid - items));
}

/** "Processing Fee (3.75%)", or without a % when it is unknown. */
export function feeLabel(pct: number | string | null | undefined): string {
  const n = Number(pct);
  return pct != null && Number.isFinite(n) && n > 0 ? `Processing Fee (${n}%)` : "Processing Fee";
}

/** Rows for a receipt: items, fee, total. Amounts formatted as $0.00. */
export function addonReceiptRows(
  lines: AddonReceiptLine[],
  fee: number,
  feePct: number | string | null | undefined,
  amountPaid: number,
): Array<[string, string]> {
  const rows: Array<[string, string]> = lines.map((l) => [l.label, `$${l.amount.toFixed(2)}`]);
  if (fee > 0) rows.push([feeLabel(feePct), `$${fee.toFixed(2)}`]);
  rows.push(["Total Paid", `$${amountPaid.toFixed(2)}`]);
  return rows;
}

export const ADDON_PAYMENT_LABEL = "Add-on Invoice (paid in full)";

export function addonReceiptSubject(reservationNumber: string): string {
  return `Payment Confirmation: Additional Services for ${reservationNumber} | Orlando Event Venue`;
}
