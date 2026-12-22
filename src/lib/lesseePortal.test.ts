import { describe, expect, it } from "vitest";
import { fill, portalReasonText, requestActions, type PortalRequest } from "./lesseePortal";

const base: PortalRequest = {
  id: "r1", kind: "closed", date: "2027-01-10", end_date: "2027-01-12", start: null, end: null, ends_next_day: false,
  notes: null, contact_name: "Maria", contact_phone: null, status: "pending", short_notice: false,
  decision_note: null, withdrawn: false, cancel_requested: false, created_at: "2026-12-22T15:00:00Z",
};

describe("lessee dashboard actions", () => {
  it("pending requests can be changed and withdrawn", () => {
    expect(requestActions(base, "2026-12-22")).toEqual({ edit: true, withdraw: true, askCancel: false });
  });
  it("approved ones can only be asked to cancel, once, while still ahead", () => {
    const a = { ...base, status: "approved" as const };
    expect(requestActions(a, "2026-12-22")).toEqual({ edit: false, withdraw: false, askCancel: true });
    expect(requestActions({ ...a, cancel_requested: true }, "2026-12-22").askCancel).toBe(false);
    expect(requestActions(a, "2027-01-13").askCancel).toBe(false);
    expect(requestActions(a, "2027-01-12").askCancel).toBe(true);
  });
  it("declined and cancelled requests have no actions", () => {
    for (const status of ["declined", "cancelled"] as const) {
      expect(requestActions({ ...base, status }, "2026-12-22")).toEqual({ edit: false, withdraw: false, askCancel: false });
    }
  });
  it("fills words and explains dashboard refusals in both languages", () => {
    expect(fill("Hi {name}, {n}s", { name: "Delia", n: 30 })).toBe("Hi Delia, 30s");
    expect(portalReasonText("not_pending", "es")).toMatch(/ya no está en espera/);
    expect(portalReasonText("not_cancellable", "en")).toMatch(/can't be cancelled/);
    expect(portalReasonText("booked", "en")).toBeNull();
  });
});
