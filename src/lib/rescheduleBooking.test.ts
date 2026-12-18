import { describe, expect, it, vi } from "vitest";
import {
  blockLabel,
  blocksInTheWay,
  describeRescheduleResult,
  isReleasableLeaseBlock,
  rescheduleBooking,
  type BlockingBlock,
  type ReschedulePayload,
} from "./rescheduleBooking";

const payload: ReschedulePayload = {
  booking_id: "b1",
  event_date: "2026-12-01",
  start_time: "09:00",
  end_time: "15:00",
  reason: null,
};

const clientReturning = (result: { data: unknown; error: unknown }) => ({
  functions: { invoke: vi.fn().mockResolvedValue(result) },
});

describe("rescheduleBooking", () => {
  it("invokes the function by name (no env-built URL) with the payload", async () => {
    const client = clientReturning({ data: { ok: true }, error: null });
    await rescheduleBooking(client, payload);
    expect(client.functions.invoke).toHaveBeenCalledWith("reschedule-booking", { body: payload });
  });

  it("returns the body of a 200 response, including business errors", async () => {
    const client = clientReturning({ data: { ok: false, error: "date_conflict" }, error: null });
    await expect(rescheduleBooking(client, payload)).resolves.toEqual({ ok: false, error: "date_conflict" });
  });

  it("reads the JSON body of a non-2xx response", async () => {
    const context = new Response(JSON.stringify({ ok: false, error: "admin_required" }), { status: 403 });
    const client = clientReturning({ data: null, error: Object.assign(new Error("non-2xx"), { context }) });
    await expect(rescheduleBooking(client, payload)).resolves.toEqual({ ok: false, error: "admin_required" });
  });

  it("throws when the error body is not JSON (e.g. an HTML page)", async () => {
    const context = new Response("<!doctype html><html></html>", { status: 404 });
    const err = Object.assign(new Error("Edge Function returned a non-2xx status code"), { context });
    const client = clientReturning({ data: null, error: err });
    await expect(rescheduleBooking(client, payload)).rejects.toBe(err);
  });
});

describe("describeRescheduleResult", () => {
  it("maps known business errors and names the conflict", () => {
    const t = describeRescheduleResult({ ok: false, error: "time_overlap", conflict: { guest: "Ana" } });
    expect(t).toMatchObject({ title: "Cannot reschedule", variant: "destructive", success: false });
    expect(t.description).toBe("That time overlaps with another booking. (Ana)");
  });

  it("covers the new server-side validations", () => {
    expect(describeRescheduleResult({ ok: false, error: "past_date" }).description).toMatch(/past/);
    expect(describeRescheduleResult({ ok: false, error: "blocked_date" }).description).toMatch(/blocked/);
  });

  it("falls back to the server message for unknown errors", () => {
    expect(describeRescheduleResult({ ok: false, error: "x", message: "boom" }).description).toBe("boom");
  });

  it("reports a no-op without claiming a reschedule", () => {
    expect(describeRescheduleResult({ ok: true, changed: false, warnings: [] })).toMatchObject({
      title: "Date unchanged",
      success: true,
    });
  });

  it("a no-op retry that still fails a follow-up is reported as a failure", () => {
    const t = describeRescheduleResult({ ok: true, changed: false, warnings: ["ghl_sync"] });
    expect(t.variant).toBe("destructive");
    expect(t.description).toContain("GHL contact sync");
  });

  it("surfaces failed follow-ups instead of a plain success", () => {
    const t = describeRescheduleResult({ ok: true, changed: true, warnings: ["ghl_sync", "balance"] });
    expect(t.success).toBe(true);
    expect(t.variant).toBe("destructive");
    expect(t.description).toContain("GHL contact sync");
    expect(t.description).toContain("remaining balance");
  });

  it("plain success when every follow-up ran", () => {
    expect(describeRescheduleResult({ ok: true, changed: true, warnings: [] })).toMatchObject({
      title: "Booking rescheduled successfully!",
      success: true,
    });
  });

  it("M-1: tells the office about a price difference and staff hours to check", () => {
    const t = describeRescheduleResult({
      ok: true,
      changed: true,
      warnings: [],
      price: { delta: -476 },
      price_review_id: "r1",
      staff_to_review: 2,
    });
    expect(t.description).toContain("$476.00 less");
    expect(t.description).toContain("hours of 2 staff members");
  });

  it("M-1: a failed staff email asks the office to tell staff, not to re-save", () => {
    const t = describeRescheduleResult({ ok: true, changed: true, warnings: ["staff_notice"] });
    expect(t.description).toMatch(/Tell them directly/);
    expect(t.description).not.toMatch(/Save the same date/);
  });

  it("M-1: explains why a past event cannot be moved", () => {
    const t = describeRescheduleResult({ ok: false, error: "event_already_happened" });
    expect(t.description).toMatch(/already happened/);
    expect(t.success).toBe(false);
  });
});

describe("lease hours in the way of a reschedule", () => {
  // The two D&R rows on Thu 2026-12-31.
  const evening: BlockingBlock = {
    id: "eve", booking_id: null, block_type: "hourly", start_date: "2026-12-31", end_date: "2026-12-31",
    start_time: "17:00:00", end_time: "23:59:00", notes: "Lease: D&R Production (Mon-Thu 5 PM-4 AM, evening part)",
    lease_tenant_id: "dr", lease_social_request_id: null, lease_hours_request_id: null,
  };
  const tail: BlockingBlock = { ...evening, id: "tail", start_time: "00:00:00", end_time: "04:00:00" };
  const target = { bookingId: "b1", bookingType: "daily", date: "2026-12-31", start: null, end: null };

  it("a full-day booking hits both rows; an afternoon one hits none", () => {
    expect(blocksInTheWay([tail, evening], target).map((b) => b.id)).toEqual(["tail", "eve"]);
    expect(
      blocksInTheWay([tail, evening], { ...target, bookingType: "hourly", start: "12:00", end: "17:00" }),
    ).toEqual([]);
    expect(blocksInTheWay([evening], { ...target, date: "2027-01-01" })).toEqual([]);
  });

  it("ignores a block left by a cancelled booking, like the server", () => {
    const left = { ...evening, lease_tenant_id: null, booking_id: "old" };
    expect(blocksInTheWay([{ ...left, bookings: { status: "cancelled" } }], target)).toEqual([]);
    expect(blocksInTheWay([{ ...left, bookings: { status: "confirmed" } }], target)).toHaveLength(1);
  });

  it("only regular lease hours can be freed", () => {
    expect(isReleasableLeaseBlock(evening)).toBe(true);
    expect(isReleasableLeaseBlock({ ...evening, lease_tenant_id: null })).toBe(false);
    expect(isReleasableLeaseBlock({ ...evening, lease_social_request_id: "s" })).toBe(false);
    expect(isReleasableLeaseBlock({ ...evening, lease_hours_request_id: "h" })).toBe(false);
  });

  it("names the lessee and flags the previous night's hours", () => {
    expect(blockLabel(evening)).toBe("Lease: D&R Production · 5:00 PM to midnight, plus that night's hours after midnight");
    expect(blockLabel(tail)).toBe("Lease: D&R Production · 12:00 AM to 4:00 AM (end of the night before)");
  });

  it("does not call a block conflict (hourly), and reminds about the other calendars", () => {
    expect(
      describeRescheduleResult({ ok: false, error: "blocked_date", conflict: { type: "hourly" } }).description,
    ).toBe("That date is blocked on the availability calendar.");
    expect(describeRescheduleResult({ ok: true, changed: true, lease_released: 1 }).description).toMatch(/Google Calendar/);
  });
});
