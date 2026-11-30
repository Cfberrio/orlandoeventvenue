// Admin pipeline for the phone (OEV Ops, phase 4 — 2026-11-30).
// Every client with a booking, by stage, with what needs the office's
// attention: balance not paid, payment failed, license missing, staff who
// declined or have not answered. Pure functions; data comes from
// useAdminPipeline.

import { sortPast, sortUpcoming } from "./staffPortal";

export interface PipelineBooking {
  id: string;
  reservation_number: string | null;
  full_name: string;
  company: string | null;
  email: string | null;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  event_type: string | null;
  number_of_guests: number | null;
  lifecycle_status: string | null;
  status: string | null;
  payment_status: string | null;
  booking_origin: string | null;
  balance_amount: number | null;
  balance_paid_at: string | null;
  created_at: string;
}

export interface PipelineAssignment {
  booking_id: string;
  status: string | null;
  response_status: string | null;
  assignment_type: string | null;
}

export type PipelineAlertCode =
  | "balance_due"
  | "no_license"
  | "no_staff"
  | "staff_declined"
  | "staff_pending";

export interface PipelineAlert {
  code: PipelineAlertCode;
  label: string;
  tone: "danger" | "warn";
}

export interface PipelineRow {
  booking: PipelineBooking;
  alerts: PipelineAlert[];
}

const OPEN_STAGES = ["pending", "confirmed", "pre_event_ready", "in_progress"];
const STAFFED_STAGES = ["confirmed", "pre_event_ready", "in_progress"];

/** The balance link goes out 15 days before the event (schedule-balance-payment). */
export const BALANCE_WINDOW_DAYS = 15;
/** Staff gaps matter when the event is this close (the dashboard looks 3 days out). */
export const STAFF_WINDOW_DAYS = 14;
/** The license upload step shipped 2026-09-23 (a5270b3); older bookings never had one. */
export const LICENSE_STEP_SINCE = "2026-09-23";

/** Whole days from today to the event ("YYYY-MM-DD" strings, both Orlando days). */
export function daysUntil(eventDate: string, today: string): number {
  const ms = Date.parse(`${eventDate}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`);
  return Math.round(ms / 86_400_000);
}

export function isCancelledBooking(b: Pick<PipelineBooking, "status" | "lifecycle_status">): boolean {
  return b.status === "cancelled" || b.status === "declined" || b.lifecycle_status === "cancelled";
}

/** Still ahead (or happening now) and not cancelled. */
export function isUpcoming(b: PipelineBooking, today: string): boolean {
  const stage = b.lifecycle_status || "pending";
  if (isCancelledBooking(b) || !OPEN_STAGES.includes(stage)) return false;
  return b.event_date >= today || stage === "in_progress";
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * What the office should look at for one booking. Only upcoming bookings get
 * alerts: past or cancelled work is not actionable from the pipeline.
 */
export function pipelineAlerts(
  b: PipelineBooking,
  ctx: { hasLicense: boolean; assignments: PipelineAssignment[] },
  today: string,
  formatMoney: (v: number) => string = (v) => `$${v.toFixed(2)}`,
): PipelineAlert[] {
  if (!isUpcoming(b, today)) return [];
  const alerts: PipelineAlert[] = [];
  const stage = b.lifecycle_status || "pending";
  const days = daysUntil(b.event_date, today);

  // Only once the balance is actually due (link sent at T-15); before that a
  // deposit-paid booking is normal and the card's payment badge says so.
  if (b.payment_status === "deposit_paid" && !b.balance_paid_at && days <= BALANCE_WINDOW_DAYS) {
    const amount = Number(b.balance_amount);
    alerts.push({
      code: "balance_due",
      label: amount > 0 ? `Balance due ${formatMoney(amount)}` : "Balance due",
      tone: "warn",
    });
  }
  // Website bookings upload a license at the signature step; admin-created
  // and invoiced bookings, and bookings from before the step existed, never
  // had one, so they are not flagged.
  if (
    b.booking_origin === "website" &&
    b.created_at >= LICENSE_STEP_SINCE &&
    (b.payment_status === "deposit_paid" || b.payment_status === "fully_paid") &&
    !ctx.hasLicense
  ) {
    alerts.push({ code: "no_license", label: "No license on file", tone: "warn" });
  }

  if (STAFFED_STAGES.includes(stage) && days <= STAFF_WINDOW_DAYS) {
    // Same staff as the readiness rule (evaluate_booking_readiness): bar
    // service is not event staff.
    const live = ctx.assignments.filter(
      (a) =>
        a.booking_id === b.id && (a.status ?? "assigned") !== "cancelled" && a.assignment_type !== "bar_service",
    );
    const declined = live.filter((a) => a.response_status === "rejected").length;
    const pending = live.filter((a) => a.response_status === "pending").length;
    if (live.length === 0) {
      alerts.push({ code: "no_staff", label: "No staff assigned", tone: "danger" });
    }
    if (declined > 0) {
      alerts.push({ code: "staff_declined", label: `${plural(declined, "staff", "staff")} declined`, tone: "danger" });
    }
    if (pending > 0) {
      alerts.push({
        code: "staff_pending",
        label: `${plural(pending, "staff member hasn't", "staff haven't")} answered`,
        tone: "warn",
      });
    }
  }
  return alerts;
}

export type PipelineTab =
  | "attention"
  | "upcoming"
  | "pending"
  | "confirmed"
  | "pre_event_ready"
  | "in_progress"
  | "post_event"
  | "done";

export const PIPELINE_TABS: Array<{ key: PipelineTab; label: string }> = [
  { key: "attention", label: "Needs attention" },
  { key: "upcoming", label: "Upcoming" },
  { key: "pending", label: "Pending review" },
  { key: "confirmed", label: "Confirmed" },
  { key: "pre_event_ready", label: "Ready" },
  { key: "in_progress", label: "In progress" },
  { key: "post_event", label: "Post event" },
  { key: "done", label: "Closed & cancelled" },
];

export function inTab(row: PipelineRow, tab: PipelineTab, today: string): boolean {
  const b = row.booking;
  const stage = b.lifecycle_status || "pending";
  const cancelled = isCancelledBooking(b);
  switch (tab) {
    case "attention":
      return row.alerts.length > 0;
    case "upcoming":
      return isUpcoming(b, today);
    case "done":
      return cancelled || stage === "closed_review_complete";
    default:
      return !cancelled && stage === tab;
  }
}

/** Name, company, email or reservation number; case-insensitive. */
export function matchesSearch(b: PipelineBooking, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [b.full_name, b.company, b.email, b.reservation_number].some((v) => (v ?? "").toLowerCase().includes(q));
}

/** Rows for one tab: future work soonest first, finished work newest first. */
export function pipelineView(rows: PipelineRow[], tab: PipelineTab, query: string, today: string): PipelineRow[] {
  const picked = rows.filter((r) => inTab(r, tab, today) && matchesSearch(r.booking, query));
  const byDate = (list: PipelineRow[]) =>
    list.map((r) => ({ ...r, event_date: r.booking.event_date, start_time: r.booking.start_time }));
  const strip = (list: Array<PipelineRow & { event_date: string }>) => list.map(({ booking, alerts }) => ({ booking, alerts }));
  return tab === "done" || tab === "post_event" ? strip(sortPast(byDate(picked))) : strip(sortUpcoming(byDate(picked)));
}

export function tabCounts(rows: PipelineRow[], today: string): Record<PipelineTab, number> {
  const counts = Object.fromEntries(PIPELINE_TABS.map((t) => [t.key, 0])) as Record<PipelineTab, number>;
  for (const row of rows) for (const t of PIPELINE_TABS) if (inTab(row, t.key, today)) counts[t.key]++;
  return counts;
}
