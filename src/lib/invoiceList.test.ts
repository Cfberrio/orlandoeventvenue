import { describe, expect, it } from "vitest";
import { addonShownStatus, invoiceTotals, mergeInvoices } from "./invoiceList";

const NOW = new Date("2026-12-04T12:00:00Z").getTime();

const inv = (id: string, status: string, created: string, total: number) => ({
  id, payment_status: status, created_at: created, amount: total, total_charged: total,
});
const addon = (id: string, status: string, created: string, total: number, over: Record<string, unknown> = {}) => ({
  id, booking_id: "B1", payment_status: status, created_at: created, link_created_at: null,
  total_amount: total, total_charged: total * 1.0375, paid_at: status === "paid" ? created : null, ...over,
});

describe("addonShownStatus", () => {
  it("a pending link older than 24h shows as expired", () => {
    expect(addonShownStatus(addon("a", "pending", "2026-12-03T11:00:00Z", 1), NOW)).toBe("expired");
    expect(addonShownStatus(addon("a", "pending", "2026-12-03T13:00:00Z", 1), NOW)).toBe("pending");
  });
  it("uses link_created_at when the link was regenerated", () => {
    expect(addonShownStatus(addon("a", "pending", "2026-11-01T00:00:00Z", 1, { link_created_at: "2026-12-04T10:00:00Z" }), NOW)).toBe("pending");
  });
  it("leaves paid, void and expired alone", () => {
    for (const s of ["paid", "void", "expired"]) expect(addonShownStatus(addon("a", s, "2026-01-01T00:00:00Z", 1), NOW)).toBe(s);
  });
});

describe("mergeInvoices", () => {
  const standalone = [inv("s1", "paid", "2026-12-01T00:00:00Z", 100), inv("s2", "pending", "2026-12-03T00:00:00Z", 50)];
  const addons = [addon("a1", "void", "2026-12-02T00:00:00Z", 374), addon("a2", "paid", "2026-12-04T00:00:00Z", 75)];

  it("puts every invoice of both kinds in one list, newest first", () => {
    expect(mergeInvoices(standalone, addons).map((r) => `${r.source}:${r.id}`)).toEqual([
      "booking:a2", "standalone:s2", "booking:a1", "standalone:s1",
    ]);
  });
  it("filters by source", () => {
    expect(mergeInvoices(standalone, addons, "booking").map((r) => r.id)).toEqual(["a2", "a1"]);
    expect(mergeInvoices(standalone, addons, "standalone").map((r) => r.id)).toEqual(["s2", "s1"]);
  });
  it("tolerates missing data", () => {
    expect(mergeInvoices(undefined, null)).toEqual([]);
  });
});

describe("invoiceTotals", () => {
  it("counts paid add-ons in Paid and Revenue, live add-on links in Pending", () => {
    const t = invoiceTotals(
      [inv("s1", "paid", "2026-12-01T00:00:00Z", 100), inv("s2", "pending", "2026-12-03T00:00:00Z", 50)],
      [
        addon("a1", "paid", "2026-12-02T00:00:00Z", 75, { total_charged: 77.81 }),
        addon("a2", "pending", "2026-12-04T06:00:00Z", 299),
        addon("a3", "pending", "2026-12-01T00:00:00Z", 299), // dead link
        addon("a4", "void", "2026-12-02T00:00:00Z", 374),
        addon("a5", "expired", "2026-12-02T00:00:00Z", 374),
      ],
      (i) => i.payment_status === "pending",
      NOW,
    );
    expect(t.paid).toBe(2);
    expect(t.paidFromBookings).toBe(1);
    expect(t.pending).toBe(2);
    expect(t.pendingFromBookings).toBe(1);
    expect(t.revenue).toBeCloseTo(177.81, 2);
    expect(t.revenueFromBookings).toBeCloseTo(77.81, 2);
  });
  it("falls back to total_amount when total_charged is missing", () => {
    const t = invoiceTotals([], [addon("a", "paid", "2026-12-01T00:00:00Z", 75, { total_charged: null })], () => false, NOW);
    expect(t.revenue).toBe(75);
  });
});
