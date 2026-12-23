import { describe, expect, it, vi } from "vitest";
import type { Lease } from "./leases";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { approvedMessage, rentSentence, waivableMonths, type RentStatus } from "./leaseBilling";

const lease = (over: Partial<Lease>): Lease =>
  ({ id: "l1", tenant_id: "t", status: "signed", monthly_rent: 1300, rent_due_day: 1, rent_auto_invoice: true,
     rent_waived_months: ["2026-12-01"], term_start: "2026-12-01", term_end: "2027-03-31", ...over }) as Lease;

const status = (over: Partial<RentStatus["invoice"] & object> = {}): RentStatus => ({
  billed_through: "2026-12-01",
  invoice: { id: "i", number: "INV-1", active: true, next_send_at: "2026-12-25T20:00:00+00:00", to: "a@b.co", cc: [], mode: "choice", last_error: null, ...over },
  leases: { l1: { lease_id: "l1", rent_month: "2027-01-01", due_date: "2027-01-01", send_at: "2026-12-25T20:00:00+00:00", amount: 1300 } },
});

describe("automatic rent wording", () => {
  it("says when, how much and for which month", () => {
    expect(rentSentence(lease({}), status()).text).toBe("Next invoice: Dec 25, 2026, $1,300.00 for January 2027 rent, due Jan 1, 2027.");
  });
  it("a draft lease waits, an off switch says so, a missing rent asks for it", () => {
    expect(rentSentence(lease({ status: "draft" }), status())).toMatchObject({ warn: true });
    expect(rentSentence(lease({ rent_auto_invoice: false }), status()).text).toMatch(/^Off\./);
    expect(rentSentence(lease({ monthly_rent: null }), status()).warn).toBe(true);
    expect(rentSentence(lease({}), { ...status(), leases: { l1: null } }).text).toBe("No rent left to bill in this lease.");
  });
  it("offers only months inside the term that are not waived yet", () => {
    expect(waivableMonths(lease({}), "2026-12-23")).toEqual(["2027-01-01", "2027-02-01", "2027-03-01"]);
  });
});

describe("approval message", () => {
  it("never claims an invoice went out when it did not", () => {
    const m = approvedMessage(true, { number: "INV-9", total: 100 }, false);
    expect(m.variant).toBe("destructive");
    expect(m.description).toContain("INV-9 for $100.00 is saved but its email did not go out");
    expect(approvedMessage(true, null, true).description).not.toContain("INV");
  });
});
