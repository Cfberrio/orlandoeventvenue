// ClickUp 1dfqjx6x0p9 (Luis, 12/04): invoices sent from inside a booking
// (booking_addon_invoices) must show on the Invoices tab next to standalone
// invoices, every status, so the office sees every invoice in one place.
// Until now only unpaid add-ons showed, in a separate card, and none of them
// counted in the Pending / Paid / Revenue tiles.

export type InvoiceSource = "all" | "standalone" | "booking";

export interface StandaloneLike {
  id: string;
  payment_status: string;
  created_at: string;
  amount: number | string;
  total_charged: number | string | null;
}

export interface AddonListRow {
  id: string;
  booking_id: string;
  payment_status: string;
  created_at: string;
  link_created_at: string | null;
  total_amount: number | string | null;
  total_charged: number | string | null;
  paid_at: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Status to show for an add-on invoice. A Stripe Checkout link dies 24h after
 * it was created; until the hourly expiry job marks the row, a "pending" row
 * whose link is older than that is shown as expired (same rule as the booking
 * page), so nobody copies a dead link or counts it as collectible.
 */
export function addonShownStatus(row: Pick<AddonListRow, "payment_status" | "link_created_at" | "created_at">, now = Date.now()): string {
  if (row.payment_status !== "pending") return row.payment_status;
  const linkAge = now - new Date(row.link_created_at ?? row.created_at).getTime();
  return linkAge > DAY_MS ? "expired" : "pending";
}

export type MergedInvoice<S, A> =
  | { source: "standalone"; id: string; created_at: string; invoice: S }
  | { source: "booking"; id: string; created_at: string; addon: A };

/** Standalone and booking invoices in one list, newest first, filtered by source. */
export function mergeInvoices<S extends StandaloneLike, A extends AddonListRow>(
  standalone: S[] | null | undefined,
  addons: A[] | null | undefined,
  source: InvoiceSource = "all",
): MergedInvoice<S, A>[] {
  const out: MergedInvoice<S, A>[] = [];
  if (source !== "booking") {
    for (const invoice of standalone ?? []) out.push({ source: "standalone", id: invoice.id, created_at: invoice.created_at, invoice });
  }
  if (source !== "standalone") {
    for (const addon of addons ?? []) out.push({ source: "booking", id: addon.id, created_at: addon.created_at, addon });
  }
  return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

const charged = (r: { total_charged: number | string | null }, fallback: number | string | null) =>
  Number(r.total_charged ?? fallback ?? 0);

export interface InvoiceTotals {
  pending: number;
  paid: number;
  revenue: number;
  /** Part of `revenue` that came from add-on invoices on bookings. */
  revenueFromBookings: number;
  paidFromBookings: number;
  pendingFromBookings: number;
}

/**
 * Tile totals across both kinds. `isPendingStandalone` is passed in because a
 * standalone "pending" row can be a recurring template that was never sent,
 * which the page already knows how to spot.
 */
export function invoiceTotals<S extends StandaloneLike, A extends AddonListRow>(
  standalone: S[] | null | undefined,
  addons: A[] | null | undefined,
  isPendingStandalone: (inv: S) => boolean,
  now = Date.now(),
): InvoiceTotals {
  const s = standalone ?? [];
  const a = addons ?? [];
  const paidStandalone = s.filter((i) => i.payment_status === "paid");
  const paidAddons = a.filter((r) => r.payment_status === "paid");
  const pendingAddons = a.filter((r) => addonShownStatus(r, now) === "pending");
  const revenueFromBookings = paidAddons.reduce((sum, r) => sum + charged(r, r.total_amount), 0);
  return {
    pending: s.filter(isPendingStandalone).length + pendingAddons.length,
    paid: paidStandalone.length + paidAddons.length,
    revenue: paidStandalone.reduce((sum, i) => sum + charged(i, i.amount), 0) + revenueFromBookings,
    revenueFromBookings,
    paidFromBookings: paidAddons.length,
    pendingFromBookings: pendingAddons.length,
  };
}
