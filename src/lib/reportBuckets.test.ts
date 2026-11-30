import { describe, expect, it } from "vitest";
import {
  cancelledTotals,
  EXTERNAL_ROW_LABEL,
  externalRow,
  grossNet,
  heldAmount,
  refundableAmount,
  refundTimestamp,
  sumPeriods,
  toCancelledReservation,
  validateRefundInput,
} from "./reportBuckets";
import { orlandoYmd } from "./orlandoDay";

describe("gross / net", () => {
  it("gross = net + card fee, to the cent", () => {
    expect(grossNet(22478.5, 843.03)).toEqual({ net: 22478.5, fees: 843.03, gross: 23321.53 });
    expect(grossNet("0.1", "0.2")).toEqual({ net: 0.1, fees: 0.2, gross: 0.3 });
    expect(grossNet(null, undefined)).toEqual({ net: 0, fees: 0, gross: 0 });
  });

  it("daily rows and monthly rows of the same range give the same totals", () => {
    const days = [
      { collected_net: 100.1, card_fees: 3.4, collected_gross: 103.5, external_amount: 197.6, cancelled_held: 8.3 },
      { collected_net: 200.2, card_fees: 6.8, collected_gross: 207, external_amount: 0, cancelled_held: -5 },
      { collected_net: 0.3, card_fees: 0, collected_gross: 0.3, external_amount: 197.6, cancelled_held: 0 },
    ];
    const month = [{ collected_net: 300.6, card_fees: 10.2, collected_gross: 310.8, external_amount: 395.2, cancelled_held: 3.3 }];
    expect(sumPeriods(days)).toEqual(sumPeriods(month));
    const t = sumPeriods(days);
    expect(t.gross).toBe(grossNet(t.net, t.fees).gross);
  });
});

describe("cancelled reservations: held = collected - refunded", () => {
  it("refunded money is never held", () => {
    expect(heldAmount(309.18, 309.18)).toBe(0);
    expect(heldAmount(8.3, 5)).toBe(3.3);
    expect(heldAmount(476.21 + 476.21, 0)).toBe(952.42);
    expect(refundableAmount(10, 12)).toBe(0);
  });

  it("recomputes net kept from collected and refunded, whatever the server sent", () => {
    const r = toCancelledReservation({
      booking_id: "b1",
      reservation_number: "OEV-5LXX9W",
      collected: "8.30",
      refunded: "5.00",
      net_kept: "8.30",
      refund_count: 1,
      refunds: [{ id: "r1", amount: "5.00", refunded_at: "2026-11-29T15:00:00Z", stripe_refund_id: null, method: "zelle", note: "partial" }],
    });
    expect(r.net_kept).toBe(3.3);
    expect(r.refunds[0]).toMatchObject({ amount: 5, method: "zelle" });
  });

  it("section totals: the 16 cancelled bookings before any refund is recorded", () => {
    const amounts = [826.89, 524, 278.05, 278.05, 309.18, 382.84, 155.25, 581, 795.76, 952.42, 392.18, 8.3, 569.59, 4.15, 247.96, 549];
    const rows = amounts.map((a, i) => toCancelledReservation({ booking_id: `b${i}`, collected: a, refunded: 0 }));
    expect(cancelledTotals(rows)).toEqual({ count: 16, collected: 6854.62, refunded: 0, held: 6854.62 });
    rows[4] = toCancelledReservation({ booking_id: "b4", collected: 309.18, refunded: 309.18 });
    expect(cancelledTotals(rows).held).toBe(6545.44);
  });
});

describe("external platforms row", () => {
  it("is labelled, carries the amount and count, and is never in Net or Gross", () => {
    const row = externalRow("2442.40", 6);
    expect(row).toEqual({ label: EXTERNAL_ROW_LABEL, amount: 2442.4, count: 6, inNetOrGross: false });
    expect(externalRow(0, null).count).toBeNull();
    const t = sumPeriods([{ collected_net: 100, card_fees: 3, collected_gross: 103, external_amount: 500 }]);
    expect(t.net).toBe(100);
    expect(t.gross).toBe(103);
    expect(t.external).toBe(500);
  });
});

describe("validateRefundInput (mirrors admin_record_refund)", () => {
  const base = {
    amount: 309.18,
    collected: 309.18,
    refunded: 0,
    method: "stripe" as const,
    stripeRefundId: "re_3PabcDEF123",
    refundedOn: "2026-05-01",
    today: "2026-11-30",
  };

  it("accepts a full Stripe refund", () => {
    expect(validateRefundInput(base)).toBeNull();
  });

  it("refuses more than what is left to refund", () => {
    expect(validateRefundInput({ ...base, refunded: 300 })).toMatch(/Only 9.18 is left/);
    expect(validateRefundInput({ ...base, amount: 309.19 })).toMatch(/Only 309.18/);
  });

  it("refuses zero, negatives and fractions of a cent", () => {
    expect(validateRefundInput({ ...base, amount: 0 })).toMatch(/amount/);
    expect(validateRefundInput({ ...base, amount: -1 })).toMatch(/amount/);
    expect(validateRefundInput({ ...base, amount: 1.005 })).toMatch(/2 decimals/);
  });

  it("Stripe needs a refund id; other methods must not carry one", () => {
    expect(validateRefundInput({ ...base, stripeRefundId: "" })).toMatch(/Stripe refund id/);
    expect(validateRefundInput({ ...base, stripeRefundId: "ch_ 123" })).toMatch(/does not look/);
    expect(validateRefundInput({ ...base, method: "zelle", stripeRefundId: "" })).toBeNull();
    expect(validateRefundInput({ ...base, method: "cash" })).toMatch(/only goes with/);
  });

  it("refuses future dates", () => {
    expect(validateRefundInput({ ...base, refundedOn: "2026-12-01" })).toMatch(/future/);
    expect(validateRefundInput({ ...base, refundedOn: "" })).toMatch(/date/);
  });
});

describe("refundTimestamp", () => {
  it("a past day lands on noon of that Orlando day", () => {
    const ts = refundTimestamp("2026-05-01", "2026-11-30");
    expect(orlandoYmd(ts)).toBe("2026-05-01");
    expect(refundTimestamp("2026-01-15", "2026-11-30")).toBe("2026-01-15T17:00:00.000Z");
  });

  it("today uses now, so the DB never sees a future time", () => {
    const now = new Date("2026-11-30T13:00:00Z");
    expect(refundTimestamp("2026-11-30", "2026-11-30", now)).toBe(now.toISOString());
  });
});
