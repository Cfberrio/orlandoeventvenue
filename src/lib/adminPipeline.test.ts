import { describe, expect, it } from "vitest";
import {
  inTab,
  matchesSearch,
  pipelineAlerts,
  pipelineView,
  tabCounts,
  type PipelineAssignment,
  type PipelineBooking,
  type PipelineRow,
} from "./adminPipeline";

const TODAY = "2026-12-01";

const booking = (over: Partial<PipelineBooking> = {}): PipelineBooking => ({
  id: "b-1",
  reservation_number: "OEV-ABC123",
  full_name: "Ana Pérez",
  company: null,
  email: "ana@example.com",
  event_date: "2026-12-10",
  start_time: "18:00:00",
  end_time: "23:00:00",
  event_type: "birthday",
  number_of_guests: 60,
  lifecycle_status: "pre_event_ready",
  status: "confirmed",
  payment_status: "fully_paid",
  booking_origin: "website",
  balance_amount: 0,
  balance_paid_at: null,
  created_at: "2026-11-01T15:00:00Z",
  ...over,
});

const accepted: PipelineAssignment = { booking_id: "b-1", status: "assigned", response_status: "accepted", assignment_type: "production" };
const codes = (b: PipelineBooking, assignments: PipelineAssignment[] = [accepted], hasLicense = true) =>
  pipelineAlerts(b, { hasLicense, assignments }, TODAY).map((a) => a.code);

describe("pipelineAlerts", () => {
  it("a ready, paid, staffed booking with a license has no alerts", () => {
    expect(codes(booking())).toEqual([]);
  });

  it("balance is only flagged once it is due (15 days out)", () => {
    expect(codes(booking({ payment_status: "deposit_paid", event_date: "2026-12-20" }))).toEqual([]);
    expect(codes(booking({ payment_status: "deposit_paid", event_date: "2026-12-16" }))).toEqual(["balance_due"]);
  });

  it("deposit paid without balance payment shows the amount due", () => {
    const alerts = pipelineAlerts(
      booking({ payment_status: "deposit_paid", balance_amount: 412.5 }),
      { hasLicense: true, assignments: [accepted] },
      TODAY,
    );
    expect(alerts.map((a) => a.label)).toContain("Balance due $412.50");
  });

  it("license only matters for paid website bookings", () => {
    expect(codes(booking(), [accepted], false)).toContain("no_license");
    expect(codes(booking({ booking_origin: "internal" }), [accepted], false)).not.toContain("no_license");
    expect(codes(booking({ payment_status: "invoiced" }), [accepted], false)).not.toContain("no_license");
    // booked before the upload step existed (2026-09-23)
    expect(codes(booking({ created_at: "2026-09-01T10:00:00Z" }), [accepted], false)).not.toContain("no_license");
  });

  it("staff: none, declined and not answered", () => {
    expect(codes(booking(), [])).toContain("no_staff");
    expect(codes(booking(), [{ ...accepted, response_status: "rejected" }])).toEqual(["staff_declined"]);
    expect(codes(booking(), [accepted, { ...accepted, response_status: "pending" }])).toEqual(["staff_pending"]);
    // a cancelled assignment is not staff
    expect(codes(booking(), [{ ...accepted, status: "cancelled" }])).toEqual(["no_staff"]);
    // another booking's staff does not count
    expect(codes(booking(), [{ ...accepted, booking_id: "b-2" }])).toEqual(["no_staff"]);
    // bar service is not event staff (same as the readiness rule)
    expect(codes(booking(), [{ ...accepted, assignment_type: "bar_service" }])).toEqual(["no_staff"]);
  });

  it("staff gaps only count within 14 days of the event", () => {
    expect(codes(booking({ event_date: "2026-12-20" }), [])).toEqual([]);
    expect(codes(booking({ event_date: "2026-12-15" }), [])).toEqual(["no_staff"]);
  });

  it("pending review bookings are not nagged about staff yet", () => {
    expect(codes(booking({ lifecycle_status: "pending" }), [])).toEqual([]);
  });

  it("past and cancelled bookings get no alerts", () => {
    expect(codes(booking({ event_date: "2026-11-20", payment_status: "deposit_paid" }), [])).toEqual([]);
    expect(codes(booking({ status: "cancelled", payment_status: "deposit_paid" }), [])).toEqual([]);
  });

  it("an event in progress keeps its alerts even if it started yesterday", () => {
    expect(codes(booking({ event_date: "2026-11-30", lifecycle_status: "in_progress" }), [])).toContain("no_staff");
  });
});

describe("tabs, search and order", () => {
  const row = (over: Partial<PipelineBooking>, alerts: PipelineRow["alerts"] = []): PipelineRow => ({
    booking: booking(over),
    alerts,
  });
  const rows: PipelineRow[] = [
    row({ id: "late", event_date: "2026-12-20" }),
    row({ id: "soon", event_date: "2026-12-02", lifecycle_status: "confirmed" }, [
      { code: "staff_pending", label: "x", tone: "warn" },
    ]),
    row({ id: "closed", event_date: "2026-11-01", lifecycle_status: "closed_review_complete" }),
    row({ id: "cancel", event_date: "2026-12-05", status: "cancelled", lifecycle_status: "cancelled" }),
    row({ id: "old-closed", event_date: "2026-10-01", lifecycle_status: "closed_review_complete" }),
  ];

  it("upcoming is soonest first and skips cancelled", () => {
    expect(pipelineView(rows, "upcoming", "", TODAY).map((r) => r.booking.id)).toEqual(["soon", "late"]);
  });

  it("done is newest first and holds closed + cancelled", () => {
    expect(pipelineView(rows, "done", "", TODAY).map((r) => r.booking.id)).toEqual(["cancel", "closed", "old-closed"]);
  });

  it("needs attention = rows with alerts; stage tabs exclude cancelled", () => {
    expect(pipelineView(rows, "attention", "", TODAY).map((r) => r.booking.id)).toEqual(["soon"]);
    expect(inTab(rows[3], "confirmed", TODAY)).toBe(false);
    const counts = tabCounts(rows, TODAY);
    expect(counts).toMatchObject({ attention: 1, upcoming: 2, confirmed: 1, pre_event_ready: 1, done: 3 });
  });

  it("search matches name, company, email and reservation number", () => {
    expect(matchesSearch(booking(), "abc123")).toBe(true);
    expect(matchesSearch(booking(), "PÉREZ")).toBe(true);
    expect(matchesSearch(booking({ company: "Acme" }), "acme")).toBe(true);
    expect(matchesSearch(booking(), "zzz")).toBe(false);
    expect(matchesSearch(booking(), "  ")).toBe(true);
  });
});
