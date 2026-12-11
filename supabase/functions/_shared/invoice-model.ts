// What a deposit or balance invoice says, as data (pure; no Deno imports).
//
// Rules every invoice follows:
// - Every line shows Full price, Discount, Net and the amount paid in this
//   payment; each column sums exactly to its total.
// - The discount and its code are always visible when one was applied.
// - Fee and total charged are the amounts persisted when the Stripe session
//   was created (what Stripe actually charged), never recomputed.

import { depositSplit } from "./deposit-split.ts";
import {
  allocateCents,
  barLineParts,
  describeDiscount,
  fromCents,
  invoiceLinesFromStored,
  toCents,
  type DiscountKind,
  type DiscountTarget,
  type PriceLine,
  type StoredBookingForInvoice,
} from "./booking-pricing.ts";
import { balanceDue, bookingTypeLabel, orlandoToday } from "./guest-timeline.ts";

export type InvoiceKind = "deposit" | "balance";

export interface InvoiceBooking extends StoredBookingForInvoice {
  reservation_number: string;
  full_name: string;
  email: string;
  event_date: string;
  event_type: string | null;
  number_of_guests: number | null;
  booking_type: string;
  start_time: string | null;
  end_time: string | null;
  processing_fee_pct: number | null;
  deposit_fee: number | null;
  deposit_total_charged: number | null;
  balance_fee: number | null;
  balance_total_charged: number | null;
  deposit_paid_at?: string | null;
  bar_guest_count?: number | null;
  bar_rate_per_guest?: number | null;
}

export interface InvoiceSnapshot {
  discount_code: string | null;
  discount_type: DiscountKind | null;
  discount_value: number | null;
  discount_applies_to: DiscountTarget | null;
  lines: unknown;
}

export interface InvoiceRow {
  label: string;
  sub?: string;
  gross: number;
  discount: number;
  net: number;
  /** Paid in THIS payment. */
  paid: number;
}

export interface InvoiceModel {
  kind: InvoiceKind;
  /** E-3: percent of the total this payment covers (deposit or balance). */
  splitPct: number;
  rows: InvoiceRow[];
  totals: { gross: number; discount: number; net: number; paid: number };
  /** e.g. "Discount code MILITARYSERVICE: 100% off base rental". Null when no discount. */
  discountNote: string | null;
  /** Deposit or balance base amount (before fee). */
  subtotalLabel: string;
  subtotal: number;
  feePct: number;
  fee: number;
  totalCharged: number;
  /** Deposit invoice: remaining balance. Balance invoice: deposit paid earlier. */
  footnote: string;
}

function money(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function isPriceLineArray(v: unknown): v is PriceLine[] {
  return Array.isArray(v) && v.every((l) =>
    l && typeof l === "object" &&
    typeof (l as PriceLine).label === "string" &&
    ["gross", "discount", "net", "deposit", "balance"].every((k) => Number.isFinite(Number((l as Record<string, unknown>)[k])))
  );
}

const sumCents = (xs: number[]) => xs.reduce((a, b) => a + toCents(b), 0);

/**
 * Lines with their deposit/balance split. Uses the checkout snapshot when it
 * still matches the stored booking to the cent; otherwise rebuilds from the
 * stored columns (identical totals, exact sums).
 */
export function resolveLines(b: InvoiceBooking, snap: InvoiceSnapshot | null): PriceLine[] {
  if (snap && isPriceLineArray(snap.lines)) {
    const lines = snap.lines.map((l) => ({
      ...l,
      gross: Number(l.gross), discount: Number(l.discount), net: Number(l.net),
      deposit: Number(l.deposit), balance: Number(l.balance),
    }));
    const matches =
      sumCents(lines.map((l) => l.net)) === toCents(b.total_amount) &&
      sumCents(lines.map((l) => l.deposit)) === toCents(b.deposit_amount) &&
      sumCents(lines.map((l) => l.balance)) === toCents(b.balance_amount) &&
      sumCents(lines.map((l) => l.discount)) === toCents(b.discount_amount);
    if (matches) return lines.filter((l) => l.gross !== 0);
  }
  return invoiceLinesFromStored(b, snap?.discount_applies_to ?? null);
}

export function buildInvoiceModel(
  kind: InvoiceKind,
  b: InvoiceBooking,
  snap: InvoiceSnapshot | null,
  fallbackFeePct: number,
  /** Orlando date the receipt is issued (YYYY-MM-DD); decides "due now" vs a due date. */
  todayOrlando: string = orlandoToday(),
): InvoiceModel {
  const lines = resolveLines(b, snap);

  const legacyBarSub = b.bar_guest_count
    ? `${b.bar_guest_count} guests${b.bar_rate_per_guest ? ` × ${money(Number(b.bar_rate_per_guest))}` : ""}`
    : undefined;

  const rows: InvoiceRow[] = lines.flatMap((l): InvoiceRow[] => {
    const paid = kind === "deposit" ? l.deposit : l.balance;
    if (l.key === "bar") {
      // 2026-12 bar policy: one receipt row per item ("OEV Bartender (…)
      // 3 h × $99", "Bar Setup"), splitting the line's columns exactly.
      const parts = barLineParts({
        legacyBarSubtotal: b.bar_subtotal,
        legacyBarLabel: b.bar_package_label,
        bartenderStartTime: b.bartender_start_time,
        bartenderEndTime: b.bartender_end_time,
        bartenderCost: b.bartender_cost,
        barSetupCost: b.bar_setup_cost,
      });
      if (parts.length > 1 && sumCents(parts.map((x) => x.amount)) === toCents(l.gross)) {
        const weights = parts.map((x) => toCents(x.amount));
        const disc = allocateCents(toCents(l.discount), weights);
        const paidParts = allocateCents(toCents(paid), weights);
        return parts.map((x, i) => ({
          label: x.label,
          sub: x.key === "legacy_bar" ? legacyBarSub : undefined,
          gross: x.amount,
          discount: fromCents(disc[i]),
          net: fromCents(weights[i] - disc[i]),
          paid: fromCents(paidParts[i]),
        }));
      }
    }
    let sub: string | undefined;
    // CM2-06: the daily window that is actually stored, not "24 hours".
    if (l.key === "base_rental") sub = bookingTypeLabel(b.booking_type, b.start_time, b.end_time) || "Hourly";
    if (l.key === "bar" && toCents(b.bar_subtotal) > 0) sub = legacyBarSub;
    return [{
      label: l.label,
      sub,
      gross: l.gross,
      discount: l.discount,
      net: l.net,
      paid,
    }];
  });

  // Guarantee the paid column sums to the stored amount even if a legacy row
  // was off by a cent (re-allocate by net).
  const target = toCents(kind === "deposit" ? b.deposit_amount : b.balance_amount);
  if (sumCents(rows.map((r) => r.paid)) !== target) {
    const parts = allocateCents(target, rows.map((r) => toCents(r.net)));
    rows.forEach((r, i) => (r.paid = fromCents(parts[i])));
  }

  const totals = {
    gross: fromCents(sumCents(rows.map((r) => r.gross))),
    discount: fromCents(sumCents(rows.map((r) => r.discount))),
    net: fromCents(sumCents(rows.map((r) => r.net))),
    paid: fromCents(target),
  };

  let discountNote: string | null = null;
  const code = (b.discount_code || snap?.discount_code || "").trim();
  if (toCents(b.discount_amount) > 0) {
    const terms =
      snap?.discount_type && snap.discount_value != null && snap.discount_applies_to
        ? `: ${describeDiscount(snap.discount_type, Number(snap.discount_value), snap.discount_applies_to)}`
        : "";
    discountNote = code
      ? `Discount code ${code.toUpperCase()}${terms} (saved ${money(Number(b.discount_amount))})`
      : `Discount applied (saved ${money(Number(b.discount_amount))})`;
  }

  const feePct = Number(b.processing_fee_pct ?? fallbackFeePct);
  const subtotal = fromCents(target);
  const persistedFee = kind === "deposit" ? b.deposit_fee : b.balance_fee;
  const persistedTotal = kind === "deposit" ? b.deposit_total_charged : b.balance_total_charged;
  const fee = persistedFee != null ? Number(persistedFee) : fromCents(Math.round(target * (feePct / 100)));
  const totalCharged = persistedTotal != null ? Number(persistedTotal) : fromCents(target + toCents(fee));

  const split = depositSplit(b);
  // CM2-04: the real due date, or "due now" for short-notice bookings (it
  // used to print "due 15 days before your event" even when that had passed).
  const due = balanceDue(b.event_date, todayOrlando);
  const footnote =
    kind === "deposit"
      ? `Final ${split.finalPct}%: ${money(Number(b.balance_amount))}, ${due.dueNow ? "due now" : `${due.phrase} (15 days before your event)`}.`
      : `First ${split.firstPct}% of ${money(Number(b.deposit_amount))} paid earlier. Event total: ${money(Number(b.total_amount))}. Booking now fully paid.`;

  return {
    kind,
    rows,
    totals,
    discountNote,
    subtotalLabel: kind === "deposit" ? `First ${split.firstPct}% Subtotal` : `Final ${split.finalPct}% Subtotal`,
    splitPct: kind === "deposit" ? split.firstPct : split.finalPct,
    subtotal,
    feePct,
    fee,
    totalCharged,
    footnote,
  };
}
