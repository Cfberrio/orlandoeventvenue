// Revenue Reports money buckets (Luis, 2026-11-30). Pure functions, no I/O.
// The database is the authority (migration 20261201101000); this mirrors its
// rules so the views add up the same way and the refund form can say no early.
//
//   Net    = booking revenue + invoices (website / internal money OEV collected)
//   Gross  = Net + card fees (what the guest paid, fee included)
//   External platforms (Peerspace, Giggster...) are their own labelled row,
//   never in Net or Gross.
//   Cancelled reservations: held = collected - refunded. Never in Net or Gross.

import { orlandoMidnightUtc } from "./orlandoDay";

export type RefundMethod = "stripe" | "cash" | "zelle" | "check" | "other";

export const REFUND_METHODS: RefundMethod[] = ["stripe", "cash", "zelle", "check", "other"];

export const EXTERNAL_ROW_LABEL = "External platforms (Peerspace, Giggster, etc.)";

export function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Gross = net + card fee, all to the cent. */
export function grossNet(net: unknown, cardFees: unknown): { net: number; fees: number; gross: number } {
  const n = round2(num(net));
  const f = round2(num(cardFees));
  return { net: n, fees: f, gross: round2(n + f) };
}

/** Money still with OEV on a cancelled booking. A refund is never "held". */
export function heldAmount(collected: unknown, refunded: unknown): number {
  return round2(num(collected) - num(refunded));
}

/** What can still be refunded (never below 0). */
export function refundableAmount(collected: unknown, refunded: unknown): number {
  return Math.max(0, heldAmount(collected, refunded));
}

export interface PeriodRow {
  collected_net?: unknown;
  card_fees?: unknown;
  collected_gross?: unknown;
  external_amount?: unknown;
  cancelled_collected?: unknown;
  cancelled_refunded?: unknown;
  cancelled_held?: unknown;
}

export interface PeriodTotals {
  net: number;
  fees: number;
  gross: number;
  external: number;
  cancelledCollected: number;
  cancelledRefunded: number;
  cancelledHeld: number;
}

/**
 * Sums day or month rows. Day rows and month rows of the same range come from
 * the same dated ledger, so both give the same totals.
 */
export function sumPeriods(rows: PeriodRow[]): PeriodTotals {
  const t = { net: 0, fees: 0, gross: 0, external: 0, cancelledCollected: 0, cancelledRefunded: 0, cancelledHeld: 0 };
  for (const r of rows) {
    t.net += num(r.collected_net);
    t.fees += num(r.card_fees);
    t.gross += num(r.collected_gross);
    t.external += num(r.external_amount);
    t.cancelledCollected += num(r.cancelled_collected);
    t.cancelledRefunded += num(r.cancelled_refunded);
    t.cancelledHeld += num(r.cancelled_held);
  }
  return {
    net: round2(t.net),
    fees: round2(t.fees),
    gross: round2(t.gross),
    external: round2(t.external),
    cancelledCollected: round2(t.cancelledCollected),
    cancelledRefunded: round2(t.cancelledRefunded),
    cancelledHeld: round2(t.cancelledHeld),
  };
}

export interface ExternalRow {
  label: string;
  amount: number;
  /** Distinct external bookings (from the range summary), null when unknown. */
  count: number | null;
  /** Always false: external money is never part of Net or Gross. */
  inNetOrGross: false;
}

export function externalRow(amount: unknown, count: unknown): ExternalRow {
  const c = count === null || count === undefined ? null : Math.trunc(num(count));
  return { label: EXTERNAL_ROW_LABEL, amount: round2(num(amount)), count: c, inNetOrGross: false };
}

export interface RefundEntry {
  id: string;
  amount: number;
  refunded_at: string;
  stripe_refund_id: string | null;
  method: RefundMethod;
  note: string | null;
}

export interface CancelledReservation {
  booking_id: string;
  reservation_number: string | null;
  guest_name: string | null;
  event_date: string | null;
  booking_origin: string | null;
  cancelled_at: string | null;
  collected: number;
  refunded: number;
  net_kept: number;
  refund_count: number;
  last_refunded_at: string | null;
  refunds: RefundEntry[];
}

export function toCancelledReservation(raw: Record<string, unknown>): CancelledReservation {
  const refunds = Array.isArray(raw.refunds) ? (raw.refunds as Record<string, unknown>[]) : [];
  const collected = round2(num(raw.collected));
  const refunded = round2(num(raw.refunded));
  return {
    booking_id: String(raw.booking_id ?? ""),
    reservation_number: (raw.reservation_number as string | null) ?? null,
    guest_name: (raw.guest_name as string | null) ?? null,
    event_date: (raw.event_date as string | null) ?? null,
    booking_origin: (raw.booking_origin as string | null) ?? null,
    cancelled_at: (raw.cancelled_at as string | null) ?? null,
    collected,
    refunded,
    // Recomputed so a refund can never be shown as held, whatever arrives.
    net_kept: heldAmount(collected, refunded),
    refund_count: Math.trunc(num(raw.refund_count)),
    last_refunded_at: (raw.last_refunded_at as string | null) ?? null,
    refunds: refunds.map((r) => ({
      id: String(r.id ?? ""),
      amount: round2(num(r.amount)),
      refunded_at: String(r.refunded_at ?? ""),
      stripe_refund_id: (r.stripe_refund_id as string | null) ?? null,
      method: (r.method as RefundMethod) ?? "other",
      note: (r.note as string | null) ?? null,
    })),
  };
}

export function cancelledTotals(rows: CancelledReservation[]): {
  count: number;
  collected: number;
  refunded: number;
  held: number;
} {
  let collected = 0;
  let refunded = 0;
  for (const r of rows) {
    collected += num(r.collected);
    refunded += num(r.refunded);
  }
  return { count: rows.length, collected: round2(collected), refunded: round2(refunded), held: heldAmount(collected, refunded) };
}

export const STRIPE_REFUND_ID = /^[a-z]{2,5}_[A-Za-z0-9]+$/;

/** Mirrors admin_record_refund's checks. Returns the first problem, or null. */
export function validateRefundInput(input: {
  amount: number;
  collected: number;
  refunded: number;
  method: RefundMethod | "";
  stripeRefundId: string;
  refundedOn: string; // yyyy-MM-dd
  today: string; // yyyy-MM-dd
}): string | null {
  if (!Number.isFinite(input.amount) || input.amount <= 0) return "Enter the amount refunded.";
  if (round2(input.amount) !== input.amount) return "Use dollars and cents (2 decimals at most).";
  const left = refundableAmount(input.collected, input.refunded);
  if (round2(input.amount) > left) return `Only ${left.toFixed(2)} is left to refund on this booking.`;
  if (!input.method) return "Choose how the money was refunded.";
  const sid = input.stripeRefundId.trim();
  if (input.method === "stripe") {
    if (!sid) return "Add the Stripe refund id (re_...).";
    if (!STRIPE_REFUND_ID.test(sid)) return "That does not look like a Stripe refund id (re_...).";
  } else if (sid) {
    return "A Stripe refund id only goes with the Stripe method.";
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.refundedOn)) return "Choose the refund date.";
  if (input.refundedOn > input.today) return "The refund date cannot be in the future.";
  return null;
}

/**
 * Timestamp sent for a refund dated on an Orlando day: noon that day, so the
 * day never shifts; today's refunds use "now" (the DB refuses future times).
 */
export function refundTimestamp(refundedOn: string, today: string, now: Date = new Date()): string {
  if (refundedOn >= today) return now.toISOString();
  return new Date(orlandoMidnightUtc(refundedOn).getTime() + 12 * 3600 * 1000).toISOString();
}
