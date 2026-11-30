import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildPricingRates,
  computeBookingPrice,
  priceMismatches,
  type PricingRates,
} from "../_shared/booking-pricing.ts";
import { packageHours, packageWindowError } from "../_shared/package-window.ts";
import {
  type BarRate,
  computeServicesDelta,
  computeUnpaidReprice,
  diffServices,
  normalizeConfig,
  servicesConfigError,
  servicesEditMode,
  storedConfig,
  type StoredServicesBooking,
} from "../_shared/services-change.ts";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

// Live venue_pricing values on 2026-11-30.
const RATES: PricingRates = {
  hourly_rate: 139,
  daily_rate: 899,
  cleaning_fee: 199,
  package_basic: 89,
  package_led: 99,
  package_workshop: 149,
  setup_breakdown: 299,
  tablecloth_rental: 5,
  tablecloth_cleaning_fee: 25,
  deposit_percentage: 50,
  processing_fee: 3.75,
};
const BAR: Record<string, BarRate> = {
  house_beer_wine: { rate: 18, label: "House Beer & Wine" },
  essential_bar: { rate: 25.63, label: "Essential Bar" },
  signature_bar: { rate: 32.13, label: "Signature Bar" },
  bespoke_bar: { rate: 39.63, label: "Bespoke Bar" },
};
const ACTIVE = new Set([
  "hourly_rate", "daily_rate", "cleaning_fee", "deposit_percentage", "processing_fee",
  "package_basic", "package_led", "package_workshop", "setup_breakdown", "tablecloth_rental",
  "house_beer_wine", "essential_bar", "signature_bar", "bespoke_bar",
]);

// Paid booking 12:00-16:00, basic package 12-16 sold at an OLD rate ($79/h).
const paid = (over: Partial<StoredServicesBooking> = {}): StoredServicesBooking => ({
  booking_type: "hourly",
  start_time: "12:00:00",
  end_time: "16:00:00",
  package: "basic",
  package_start_time: "12:00:00",
  package_end_time: "16:00:00",
  setup_breakdown: false,
  tablecloths: false,
  tablecloth_quantity: 0,
  bar_package: "none",
  bar_guest_count: null,
  bar_subtotal: 0,
  bar_rate_per_guest: 0,
  base_rental: 556,
  cleaning_fee: 199,
  package_cost: 316,
  optional_services: 0,
  discount_amount: 0,
  total_amount: 1071,
  taxes_fees: 0,
  ...over,
});
const cfg = (b: StoredServicesBooking, over: Record<string, unknown>) => normalizeConfig({ ...storedConfig(b), ...over });

describe("package window (E-1)", () => {
  it("the frontend copy is byte-identical to the edge module", () => {
    expect(read("src/lib/packageWindow.ts")).toBe(read("supabase/functions/_shared/package-window.ts"));
  });

  it("rejects a package outside the event window (audit example: event 12-14, package 12-16)", () => {
    const err = packageWindowError(
      { package: "basic", packageStartTime: "12:00", packageEndTime: "16:00" },
      { startTime: "12:00:00", endTime: "14:00:00" },
    );
    expect(err).toMatch(/inside the event window \(12:00 - 14:00\)/);
  });

  it("accepts a package inside the window, any length (no 4h minimum for admins)", () => {
    expect(packageWindowError({ package: "basic", packageStartTime: "12:00", packageEndTime: "14:00" }, { startTime: "12:00", endTime: "14:00" })).toBeNull();
    expect(packageWindowError({ package: "led", packageStartTime: "13:00", packageEndTime: "14:00" }, { startTime: "12:00", endTime: "14:00" })).toBeNull();
    expect(packageHours({ package: "led", packageStartTime: "13:00", packageEndTime: "14:30" })).toBe(1.5);
  });

  it("requires end after start and both times; no package needs nothing", () => {
    expect(packageWindowError({ package: "basic", packageStartTime: "14:00", packageEndTime: "12:00" }, { startTime: null, endTime: null })).toMatch(/after its start/);
    expect(packageWindowError({ package: "basic", packageStartTime: "", packageEndTime: "12:00" }, { startTime: null, endTime: null })).toMatch(/start and an end/);
    expect(packageWindowError({ package: "none", packageStartTime: null, packageEndTime: null }, { startTime: "12:00", endTime: "14:00" })).toBeNull();
  });

  it("the database enforces the same window", () => {
    const mig = read("supabase/migrations/20261201103000_edit_services_catalog.sql");
    expect(mig).toMatch(/v_ps < v_b\.start_time OR v_pe > v_b\.end_time/);
    expect(mig).toMatch(/must be inside the event window/);
  });
});

describe("repricing a paid booking (delta)", () => {
  it("zero: same services -> no difference, even though the catalog rate changed since the sale", () => {
    const b = paid();
    const d = computeServicesDelta(b, storedConfig(b), RATES, BAR, null);
    expect(d.delta).toBe(0);
    expect(d.package_cost).toBe(316);
    expect(diffServices(storedConfig(b), storedConfig(b)).any).toBe(false);
  });

  it("up: adding setup charges today's setup price", () => {
    const b = paid();
    const d = computeServicesDelta(b, cfg(b, { setup_breakdown: true }), RATES, BAR, null);
    expect(d.delta).toBe(299);
    expect(d.delta_optional_services).toBe(299);
    expect(d.new_total).toBe(1370);
  });

  it("up: adding tablecloths includes the cleaning fee", () => {
    const b = paid();
    const d = computeServicesDelta(b, cfg(b, { tablecloths: true, tablecloth_quantity: 4 }), RATES, BAR, null);
    expect(d.delta).toBe(45);
  });

  it("down: shortening the package by 2h credits 2h at today's rate", () => {
    const b = paid();
    const d = computeServicesDelta(b, cfg(b, { package_end_time: "14:00" }), RATES, BAR, null);
    expect(d.delta).toBe(-178);
    expect(d.package_cost).toBe(138);
  });

  it("down: removing the package comes off at exactly what was charged ($316 sold at $79/h, not 4 x $89)", () => {
    const b = paid();
    const d = computeServicesDelta(b, cfg(b, { package: "none" }), RATES, BAR, null);
    expect(d.delta).toBe(-316);
    expect(d.package_cost).toBe(0);
  });

  it("switching package: old one off at what was charged, new one in full at today's rate", () => {
    const b = paid(); // Basic sold at $316
    const d = computeServicesDelta(b, cfg(b, { package: "led" }), RATES, BAR, null);
    expect(d.package_cost).toBe(396); // LED $99 x 4h
    expect(d.delta).toBe(80); // same as removing Basic (-316) and adding LED (+396)
  });

  it("bar: adding 50 guests of Essential Bar prices like the database trigger", () => {
    const b = paid();
    const d = computeServicesDelta(b, cfg(b, { bar_package: "essential_bar", bar_guest_count: 50 }), RATES, BAR, null);
    expect(d.delta).toBe(1281.5);
    expect(d.bar_subtotal).toBe(1281.5);
    expect(d.bar_rate_per_guest).toBe(25.63);
  });

  it("bar: removing it credits exactly the stored subtotal", () => {
    const b = paid({ bar_package: "signature_bar", bar_guest_count: 40, bar_subtotal: 1200, bar_rate_per_guest: 30, total_amount: 2271 });
    const d = computeServicesDelta(b, cfg(b, { bar_package: "none" }), RATES, BAR, null);
    expect(d.delta).toBe(-1200);
  });

  it("a discount on the base rental does not move; a % discount on the total follows the change", () => {
    const b = paid({ discount_amount: 55.6, total_amount: 1015.4 });
    const onBase = computeServicesDelta(b, cfg(b, { setup_breakdown: true }), RATES, BAR, { type: "percentage", value: 10, applies_to: "base_rental" });
    expect(onBase.delta).toBe(299);
    expect(onBase.delta_discount).toBe(0);
    const b2 = paid({ discount_amount: 107.1, total_amount: 963.9 });
    const onTotal = computeServicesDelta(b2, cfg(b2, { setup_breakdown: true }), RATES, BAR, { type: "percentage", value: 10, applies_to: "total" });
    expect(onTotal.delta_discount).toBe(29.9);
    expect(onTotal.delta).toBe(269.1);
  });

  it("the parts always add up to the delta the database re-checks", () => {
    const b = paid({ setup_breakdown: true, optional_services: 299, total_amount: 1370 });
    const d = computeServicesDelta(b, cfg(b, { setup_breakdown: false, tablecloths: true, tablecloth_quantity: 2, package: "workshop", package_start_time: "13:00", package_end_time: "15:00", bar_package: "house_beer_wine", bar_guest_count: 10 }), RATES, BAR, null);
    const parts = Math.round((d.delta_package_cost + d.delta_optional_services + d.delta_bar_subtotal - d.delta_discount) * 100);
    expect(Math.round(d.delta * 100)).toBe(parts);
    expect(Math.round((d.old_total + d.delta) * 100)).toBe(Math.round(d.new_total * 100));
  });
});

describe("repricing an unpaid website booking", () => {
  const unpaid = paid({ package_cost: 356, total_amount: 1111 }); // sold at today's $89/h

  it("produces exactly what create-checkout will compute and accept", () => {
    const next = cfg(unpaid, { setup_breakdown: true, bar_package: "essential_bar", bar_guest_count: 20 });
    const r = computeUnpaidReprice(unpaid, next, RATES, BAR, null);
    // create-checkout re-prices the STORED row (bar_subtotal comes from the trigger).
    const checkout = computeBookingPrice({
      bookingType: "hourly", startTime: "12:00:00", endTime: "16:00:00",
      package: "basic", packageStartTime: "12:00:00", packageEndTime: "16:00:00",
      setupBreakdown: true, tablecloths: false, tableclothQuantity: 0, barSubtotal: 512.6,
    }, RATES, null);
    expect(priceMismatches({ ...r, discount_code: null }, checkout)).toEqual([]);
    expect(r.total_amount).toBe(1922.6);
    expect(r.deposit_amount + r.balance_amount).toBeCloseTo(r.total_amount, 2);
    expect(r.delta).toBe(811.6);
  });

  it("keeps an unchanged bar at its stored subtotal (checkout does not re-rate the bar)", () => {
    const b = paid({ bar_package: "essential_bar", bar_guest_count: 20, bar_subtotal: 500, total_amount: 1611 });
    const r = computeUnpaidReprice(b, cfg(b, { setup_breakdown: true }), RATES, BAR, null);
    expect(r.bar_subtotal).toBe(500);
  });
});

describe("validation and modes", () => {
  it("refuses a changed service whose catalog price is turned off; unchanged ones keep their sold price", () => {
    const b = paid();
    const active = new Set([...ACTIVE].filter((k) => k !== "setup_breakdown" && k !== "package_basic"));
    const next = cfg(b, { setup_breakdown: true });
    expect(servicesConfigError(next, b, active, diffServices(storedConfig(b), next))).toMatch(/setup_breakdown/);
    const same = cfg(b, { tablecloths: true, tablecloth_quantity: 1 });
    expect(servicesConfigError(same, b, active, diffServices(storedConfig(b), same))).toBeNull();
  });

  it("bar needs guests; package must be inside the window", () => {
    const b = paid();
    const noGuests = cfg(b, { bar_package: "bespoke_bar", bar_guest_count: null });
    expect(servicesConfigError(noGuests, b, ACTIVE, diffServices(storedConfig(b), noGuests))).toMatch(/guest count/);
    const outside = cfg(b, { package_end_time: "17:00" });
    expect(servicesConfigError(outside, b, ACTIVE, diffServices(storedConfig(b), outside))).toMatch(/inside the event window/);
  });

  it("modes: unpaid website re-prices, paid goes to review, other origins are refused", () => {
    expect(servicesEditMode({ booking_origin: "website", payment_status: "pending" }).mode).toBe("unpaid_reprice");
    expect(servicesEditMode({ booking_origin: "website", payment_status: "deposit_paid", deposit_paid_at: "x" }).mode).toBe("review");
    expect(servicesEditMode({ booking_origin: "website", payment_status: "fully_paid" }).mode).toBe("review");
    expect(servicesEditMode({ booking_origin: "external", payment_status: "fully_paid" }).mode).toBeNull();
    expect(servicesEditMode({ booking_origin: "website", payment_status: "pending", status: "cancelled" }).mode).toBeNull();
  });
});

describe("catalog price flow to server validation (E-2)", () => {
  const rows = [
    { item_key: "hourly_rate", price: 139 },
    { item_key: "daily_rate", price: 899 },
    { item_key: "cleaning_fee", price: 199 },
    { item_key: "package_basic", price: 95, label: "Basic A/V (renamed)" },
    { item_key: "package_led", price: 99 },
    { item_key: "package_workshop", price: 149 },
    { item_key: "setup_breakdown", price: 299 },
    { item_key: "tablecloth_rental", price: 5, extra_fee: 25 },
    { item_key: "deposit_percentage", price: 50 },
    { item_key: "processing_fee", price: 3.75 },
  ];
  const input = {
    bookingType: "hourly" as const, startTime: "12:00", endTime: "16:00",
    package: "basic" as const, packageStartTime: "12:00", packageEndTime: "16:00",
  };

  it("an edited price is what the booking page shows AND what create-checkout re-checks", () => {
    const rates = buildPricingRates(rows);
    const price = computeBookingPrice(input, rates, null);
    expect(price.packageCost).toBe(380);
    // A booking stored with the old $89 price is refused at checkout...
    const oldStored = computeBookingPrice(input, RATES, null);
    const asStored = (p: typeof price) => ({
      base_rental: p.baseRental, cleaning_fee: p.cleaningFee, package_cost: p.packageCost,
      optional_services: p.optionalServices, discount_amount: 0, discount_code: null,
      total_amount: p.total, deposit_amount: p.deposit, balance_amount: p.balance,
    });
    expect(priceMismatches(asStored(oldStored), price)).toContain("package_cost");
    // ...and one stored with the new price passes.
    expect(priceMismatches(asStored(price), price)).toEqual([]);
  });

  it("an edited package label reaches the invoice line", () => {
    const price = computeBookingPrice(input, buildPricingRates(rows), null);
    expect(price.lines.find((l) => l.key === "package")?.label).toBe("Basic A/V (renamed)");
    expect(computeBookingPrice(input, RATES, null).lines.find((l) => l.key === "package")?.label).toBe("Basic A/V Package");
  });

  it("a bar package turned off in Pricing blocks checkout instead of charging the hardcoded rate", () => {
    // billing-server.ts imports SMTP from a URL, so it is checked as source.
    const billing = read("supabase/functions/_shared/billing-server.ts");
    expect(billing).toMatch(/if \(b\.bar_package && b\.bar_package !== "none"\) keys\.push\(b\.bar_package\);/);
    expect(read("supabase/functions/create-checkout/index.ts")).toMatch(/requiredPriceKeys\(booking\)/);
  });

  it("a failed snapshot read stops a discounted services change instead of pricing it as a fixed discount", () => {
    const billing = read("supabase/functions/_shared/billing-server.ts");
    expect(billing).toMatch(/if \(opts\.throwOnError\) throw new Error/);
    const fn = read("supabase/functions/update-booking-services/index.ts");
    expect(fn).toMatch(/loadLatestSnapshot\(supabase, bookingId, \{ throwOnError: true \}\)/);
    expect(fn).toMatch(/error: "snapshot_read_failed"/);
  });
});
