// One remaining balance for a multi-day series (ClickUp 1dfqjx6wgtn).
// A week rental is N bookings sharing series_id. The office sees and sends ONE
// balance for the week; the database builds and settles it
// (admin_create_series_balance_invoice + invoices_series_balance_paid trigger).

export interface SeriesDay {
  id: string;
  series_id: string | null;
  reservation_number: string | null;
  event_date: string; // YYYY-MM-DD
  start_time?: string | null;
  balance_amount: number | string | null;
  deposit_paid_at: string | null;
  balance_paid_at: string | null;
  status: string;
  lifecycle_status?: string | null;
}

export interface SeriesSummary {
  days: SeriesDay[];
  firstDay: SeriesDay;
  lastDay: SeriesDay;
  /** Sum of the balances still owed (days with the first payment recorded). */
  openBalance: number;
  openDays: number;
  /** Days whose first payment is not recorded yet. */
  unpaidFirstDays: number;
  fullyPaid: boolean;
  /** Office rule (Luis 2026-12-01): due two weeks before the first day. */
  dueDate: string;
}

const isCancelled = (d: SeriesDay) => d.status === "cancelled" || d.lifecycle_status === "cancelled";
const cents = (v: number | string | null) => Math.round(Number(v || 0) * 100);

const byDate = (a: SeriesDay, b: SeriesDay) =>
  a.event_date.localeCompare(b.event_date) || (a.start_time || "").localeCompare(b.start_time || "");

export function addDaysISO(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** Summary of the live (not cancelled) days of a series, or null when none. */
export function summarizeSeries(all: SeriesDay[]): SeriesSummary | null {
  const days = all.filter((d) => !isCancelled(d)).sort(byDate);
  if (days.length === 0) return null;
  const open = days.filter((d) => d.deposit_paid_at && !d.balance_paid_at && cents(d.balance_amount) > 0);
  return {
    days,
    firstDay: days[0],
    lastDay: days[days.length - 1],
    openBalance: open.reduce((s, d) => s + cents(d.balance_amount), 0) / 100,
    openDays: open.length,
    unpaidFirstDays: days.filter((d) => !d.deposit_paid_at).length,
    fullyPaid: days.every((d) => !!d.balance_paid_at),
    dueDate: addDaysISO(days[0].event_date, -14),
  };
}

/** Group bookings by series_id (bookings without one are skipped). */
export function groupSeries(bookings: SeriesDay[]): Map<string, SeriesSummary> {
  const groups = new Map<string, SeriesDay[]>();
  for (const b of bookings) {
    if (!b.series_id) continue;
    const list = groups.get(b.series_id) ?? [];
    list.push(b);
    groups.set(b.series_id, list);
  }
  const out = new Map<string, SeriesSummary>();
  for (const [id, list] of groups) {
    const s = summarizeSeries(list);
    if (s && s.days.length > 1) out.set(id, s);
  }
  return out;
}
