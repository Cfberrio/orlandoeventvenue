import { describe, expect, it } from "vitest";
import {
  buildProductionRequestEmail,
  daysUntilEvent,
  formatClock,
  isProducerAssignment,
  staffRoleKey,
  productionRequestSkipReason,
  productionScheduleUrl,
  safeFileName,
  uploadRefusal,
  purgeBatches,
  PRODUCTION_MAX_FILE_BYTES,
  PRODUCTION_MAX_BOOKING_BYTES,
  PRODUCTION_PURGE_GRACE_HOURS,
  type ProductionRequestInput,
} from "../_shared/production-schedule.ts";
import { readFileSync } from "node:fs";

// 2026-12-02 15:00 UTC = 10:00 AM Orlando
const NOW = new Date("2026-12-02T15:00:00Z");

const base = (over: Partial<ProductionRequestInput> = {}): ProductionRequestInput => ({
  mode: "auto",
  status: "confirmed",
  lifecycle_status: "pre_event_ready",
  package: "led",
  payment_status: "fully_paid",
  email: "guest@example.com",
  event_date: "2026-12-08",
  addonInvoicePending: false,
  scheduleStatus: "not_started",
  editDeadline: "2026-12-07T23:00:00Z",
  now: NOW,
  ...over,
});

describe("daysUntilEvent", () => {
  it("counts Orlando calendar days", () => {
    expect(daysUntilEvent("2026-12-02", NOW)).toBe(0);
    expect(daysUntilEvent("2026-12-09", NOW)).toBe(7);
    // 03:00 UTC on Dec 3 is still Dec 2 in Orlando
    expect(daysUntilEvent("2026-12-03", new Date("2026-12-03T03:00:00Z"))).toBe(1);
  });
});

describe("productionRequestSkipReason (auto)", () => {
  it("sends a fully paid production booking within 7 days", () => {
    expect(productionRequestSkipReason(base())).toBeNull();
    expect(productionRequestSkipReason(base({ event_date: "2026-12-09", editDeadline: "2026-12-08T23:00:00Z" }))).toBeNull();
  });
  it("waits until 7 days before", () => {
    expect(productionRequestSkipReason(base({ event_date: "2026-12-10", editDeadline: "2026-12-09T23:00:00Z" }))).toBe("too_early");
  });
  it("needs full payment and no pending add-on invoice", () => {
    expect(productionRequestSkipReason(base({ payment_status: "deposit_paid" }))).toBe("not_fully_paid");
    expect(productionRequestSkipReason(base({ addonInvoicePending: true }))).toBe("addon_invoice_pending");
  });
  it("skips cancelled, no package, no email, already submitted", () => {
    expect(productionRequestSkipReason(base({ status: "cancelled" }))).toBe("booking_inactive");
    expect(productionRequestSkipReason(base({ lifecycle_status: "cancelled" }))).toBe("booking_inactive");
    expect(productionRequestSkipReason(base({ package: "none" }))).toBe("no_production_package");
    expect(productionRequestSkipReason(base({ email: "  " }))).toBe("no_email");
    expect(productionRequestSkipReason(base({ scheduleStatus: "submitted" }))).toBe("already_submitted");
  });
  it("never sends once editing is closed", () => {
    expect(productionRequestSkipReason(base({ editDeadline: "2026-12-02T14:59:00Z" }))).toBe("editing_closed");
    expect(productionRequestSkipReason(base({ editDeadline: null }))).toBe("editing_closed");
  });
});

describe("productionRequestSkipReason (manual)", () => {
  it("ignores payment, timing and submitted state", () => {
    expect(
      productionRequestSkipReason(
        base({ mode: "manual", payment_status: "deposit_paid", event_date: "2027-01-30", editDeadline: "2027-01-29T23:00:00Z", scheduleStatus: "submitted" }),
      ),
    ).toBeNull();
  });
  it("still refuses inactive bookings and closed editing", () => {
    expect(productionRequestSkipReason(base({ mode: "manual", status: "declined" }))).toBe("booking_inactive");
    expect(productionRequestSkipReason(base({ mode: "manual", editDeadline: "2026-12-01T00:00:00Z" }))).toBe("editing_closed");
  });
});

describe("email", () => {
  it("links to the token URL and escapes the guest name", () => {
    const url = productionScheduleUrl("11111111-2222-3333-4444-555555555555");
    const { html, subject } = buildProductionRequestEmail({
      fullName: "<b>Ana</b> Lopez",
      reservationNumber: "OEV-ABC123",
      eventDate: "2026-12-08",
      startTime: "18:00:00",
      endTime: "22:00:00",
      packageName: "led",
      url,
      editDeadline: "2026-12-07T23:00:00Z",
    });
    expect(subject).toMatch(/Screen/);
    expect(html).toContain("https://orlandoeventvenue.org/production?t=11111111-2222-3333-4444-555555555555");
    expect(html).not.toContain("<b>Ana</b>");
    expect(html).toContain("OEV-ABC123");
    expect(html).toContain("LED Production");
    expect(html).toContain("6:00 PM – 10:00 PM");
    expect(html).toContain("Monday, Dec 7 at 6:00 PM");
  });
  it("formats clock times", () => {
    expect(formatClock("00:30:00")).toBe("12:30 AM");
    expect(formatClock("12:00")).toBe("12:00 PM");
    expect(formatClock(null)).toBeNull();
  });
});

describe("uploads", () => {
  it("accepts supported types up to 2 GB", () => {
    expect(uploadRefusal({ contentType: "video/mp4", size: 1900 * 1024 * 1024, existingFiles: 0 })).toBeNull();
    expect(uploadRefusal({ contentType: "video/mp4", size: 2 * 1024 * 1024 * 1024, existingFiles: 0 })).toBeNull();
    expect(uploadRefusal({ contentType: "video/mp4", size: 2 * 1024 * 1024 * 1024 + 1, existingFiles: 0 })).toBe("file_too_large");
    expect(uploadRefusal({ contentType: "text/html", size: 10, existingFiles: 0 })).toBe("unsupported_type");
    expect(uploadRefusal({ contentType: "image/png", size: 0, existingFiles: 0 })).toBe("empty_file");
    expect(uploadRefusal({ contentType: "image/png", size: 10, existingFiles: 60 })).toBe("too_many_files");
  });
  it("sanitizes file names", () => {
    expect(safeFileName("../../etc/passwd")).toBe("passwd");
    expect(safeFileName("Mi Video Final (1).mp4")).toBe("Mi_Video_Final_1_.mp4");
    expect(safeFileName("")).toBe("file");
  });
});

describe("producer reminder", () => {
  const a = (over: Record<string, string | null> = {}) => ({
    assignment_role: "Production",
    assignment_type: "other",
    status: "assigned",
    response_status: "accepted",
    ...over,
  });
  it("maps roles like public._staff_role_key", () => {
    expect(staffRoleKey("Production", "other")).toBe("production");
    expect(staffRoleKey(null, "production")).toBe("production");
    expect(staffRoleKey("Custodial", "cleaning")).toBe("cleaning");
    expect(staffRoleKey("Assistant", null)).toBe("assistant");
    expect(staffRoleKey("Bartender", "bar_service")).toBe("bartender");
  });
  it("accepts a live Production assignment, pending or accepted", () => {
    expect(isProducerAssignment(a())).toBe(true);
    expect(isProducerAssignment(a({ response_status: null, status: null }))).toBe(true);
    expect(isProducerAssignment(a({ assignment_role: null, assignment_type: "production" }))).toBe(true);
  });
  it("refuses other roles, cancelled and rejected assignments", () => {
    expect(isProducerAssignment(a({ assignment_role: "Assistant" }))).toBe(false);
    expect(isProducerAssignment(a({ assignment_role: "Custodial", assignment_type: "cleaning" }))).toBe(false);
    expect(isProducerAssignment(a({ status: "cancelled" }))).toBe(false);
    expect(isProducerAssignment(a({ response_status: "rejected" }))).toBe(false);
  });
});

describe("limits stay in step", () => {
  const migration = readFileSync("supabase/migrations/20261208160000_production_media_limits_and_purge.sql", "utf8");
  it("bucket and per-booking quota match the edge constants", () => {
    expect(PRODUCTION_MAX_FILE_BYTES).toBe(2147483648);
    expect(PRODUCTION_MAX_BOOKING_BYTES).toBe(10737418240);
    expect(migration).toContain(`file_size_limit = ${PRODUCTION_MAX_FILE_BYTES}`);
    expect(migration).toContain(`v_bytes + p_size > ${PRODUCTION_MAX_BOOKING_BYTES}`);
  });
  it("purge grace and cron are set", () => {
    expect(PRODUCTION_PURGE_GRACE_HOURS).toBe(4);
    expect(migration).toContain("'production-media-purge', '15 10 * * *'");
    expect(migration).toContain("public._internal_call_headers()");
  });
});

describe("purgeBatches", () => {
  const A = "11111111-1111-1111-1111-111111111111";
  const B = "22222222-2222-2222-2222-222222222222";
  it("groups by booking and sums bytes", () => {
    const out = purgeBatches([
      { booking_id: A, path: `bookings/${A}/x.mp4`, size_bytes: "100" },
      { booking_id: B, path: `bookings/${B}/y.pdf`, size_bytes: 5 },
      { booking_id: A, path: `bookings/${A}/z.png`, size_bytes: 7 },
    ]);
    expect(out).toEqual([
      { booking_id: A, paths: [`bookings/${A}/x.mp4`, `bookings/${A}/z.png`], bytes: 107 },
      { booking_id: B, paths: [`bookings/${B}/y.pdf`], bytes: 5 },
    ]);
  });
  it("splits big bookings into batches", () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ booking_id: A, path: `bookings/${A}/${i}`, size_bytes: 1 }));
    const out = purgeBatches(rows, 2);
    expect(out.map((b) => b.paths.length)).toEqual([2, 2, 1]);
  });
  it("never touches a path outside the booking folder and drops duplicates", () => {
    const out = purgeBatches([
      { booking_id: A, path: `bookings/${B}/other.mp4`, size_bytes: 1 },
      { booking_id: A, path: `../bookings/${A}/x`, size_bytes: 1 },
      { booking_id: A, path: "", size_bytes: 1 },
      { booking_id: A, path: `bookings/${A}/x`, size_bytes: 1 },
      { booking_id: A, path: `bookings/${A}/x`, size_bytes: 1 },
    ]);
    expect(out).toEqual([{ booking_id: A, paths: [`bookings/${A}/x`], bytes: 1 }]);
  });
  it("returns nothing for no rows", () => {
    expect(purgeBatches([])).toEqual([]);
  });
});
