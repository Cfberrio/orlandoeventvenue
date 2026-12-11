// 2026-12 bar policy (ClickUp 1dfqjx6yzpd): BYOB + required OEV bartender by
// the hour ($99/h, 2-hour minimum, inside the reservation) + optional Bar
// Setup ($99 flat). Pricing, server rejection, services edits, receipts and
// the migrations that back them.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BARTENDER_ERRORS,
  FALLBACK_RATES,
  barLineParts,
  bartenderHoursProblem,
  bartenderLineLabel,
  buildPricingRates,
  computeBookingPrice,
  formatClock,
  invoiceLinesFromStored,
  priceMismatches,
  type PricingRates,
} from "../_shared/booking-pricing.ts";
import {
  computeServicesDelta,
  computeUnpaidReprice,
  diffServices,
  normalizeConfig,
  servicesConfigError,
  serviceKeysNeeded,
  storedConfig,
  type StoredServicesBooking,
} from "../_shared/services-change.ts";
import { buildInvoiceModel, type InvoiceBooking } from "../_shared/invoice-model.ts";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

const RATES: PricingRates = {
  ...FALLBACK_RATES,
  hourly_rate: 139,
  cleaning_fee: 199,
  package_basic: 89,
  setup_breakdown: 299,
  bartender_rate: 99,
  bar_setup: 99,
  deposit_percentage: 50,
  processing_fee: 3.75,
};

// Hourly 6-11 PM reservation.
const EVENING = { bookingType: "hourly" as const, startTime: "18:00", endTime: "23:00" };

describe("bartender pricing", () => {
  it("reads bartender and bar_setup from venue_pricing", () => {
    const r = buildPricingRates([
      { item_key: "bartender", price: "99" },
      { item_key: "bar_setup", price: 99 },
    ]);
    expect(r.bartender_rate).toBe(99);
    expect(r.bar_setup).toBe(99);
  });

  it("charges hours × $99 on the bar line", () => {
    const p = computeBookingPrice(
      { ...EVENING, alcoholServed: true, bartenderStartTime: "19:00", bartenderEndTime: "22:00" },
      RATES,
      null,
    );
    expect(p.bartenderHours).toBe(3);
    expect(p.bartenderCost).toBe(297);
    expect(p.barSetupCost).toBe(0);
    const bar = p.lines.find((l) => l.key === "bar")!;
    expect(bar.gross).toBe(297);
    expect(bar.label).toBe("OEV Bartender (7:00 PM – 10:00 PM) 3 h × $99");
    // 5 h × 139 + 199 + 297
    expect(p.total).toBe(695 + 199 + 297);
  });

  it("half hours are priced exactly (2.5 h = $247.50)", () => {
    const p = computeBookingPrice(
      { ...EVENING, alcoholServed: true, bartenderStartTime: "19:00", bartenderEndTime: "21:30" },
      RATES,
      null,
    );
    expect(p.bartenderCost).toBe(247.5);
  });

  it("Bar Setup is $99 flat and shares the bar line", () => {
    const p = computeBookingPrice(
      { ...EVENING, alcoholServed: true, bartenderStartTime: "19:00", bartenderEndTime: "21:00", barSetup: true },
      RATES,
      null,
    );
    expect(p.barSetupCost).toBe(99);
    const bar = p.lines.find((l) => l.key === "bar")!;
    expect(bar.gross).toBe(198 + 99);
    expect(bar.label).toBe("OEV Bartender (7:00 PM – 9:00 PM) 2 h × $99 + Bar Setup");
  });

  it("no alcohol = no bartender charge even if times are left over", () => {
    const p = computeBookingPrice(
      { ...EVENING, alcoholServed: false, bartenderStartTime: "19:00", bartenderEndTime: "22:00" },
      RATES,
      null,
    );
    expect(p.bartenderCost).toBe(0);
    expect(p.lines.find((l) => l.key === "bar")).toBeUndefined();
  });

  it("invalid hours are never priced (callers reject them first)", () => {
    const short = computeBookingPrice(
      { ...EVENING, alcoholServed: true, bartenderStartTime: "19:00", bartenderEndTime: "20:00" },
      RATES,
      null,
    );
    expect(short.bartenderCost).toBe(0);
  });

  it("a total-booking discount spreads onto the bar line too", () => {
    const p = computeBookingPrice(
      { ...EVENING, alcoholServed: true, bartenderStartTime: "19:00", bartenderEndTime: "22:00" },
      RATES,
      { code: "T", discount_type: "percentage", discount_value: 10, applies_to: "total", applies_to_hourly: true, applies_to_daily: true },
    );
    const bar = p.lines.find((l) => l.key === "bar")!;
    expect(bar.discount).toBeCloseTo(29.7, 2);
  });
});

describe("bartender hours validation (client + server share bartenderHoursProblem)", () => {
  const base = { alcoholServed: true, startTime: "18:00:00", endTime: "23:00:00" };

  it("no alcohol: nothing to check", () => {
    expect(bartenderHoursProblem({ alcoholServed: false })).toBeNull();
  });

  it("alcohol without hours is rejected", () => {
    expect(bartenderHoursProblem({ ...base })?.message).toBe(BARTENDER_ERRORS.missing);
    expect(BARTENDER_ERRORS.missing).toBe("Choose bartender hours: alcohol can only be served by an OEV bartender.");
  });

  it("under the 2-hour minimum is rejected", () => {
    const p = bartenderHoursProblem({ ...base, bartenderStartTime: "19:00", bartenderEndTime: "20:30" });
    expect(p?.code).toBe("too_short");
    expect(p?.message).toBe("Bartender hours must be at least 2 hours.");
  });

  it("end before start is rejected", () => {
    expect(bartenderHoursProblem({ ...base, bartenderStartTime: "22:00", bartenderEndTime: "19:00" })?.code).toBe("too_short");
  });

  it("hours outside the reservation are rejected", () => {
    const early = bartenderHoursProblem({ ...base, bartenderStartTime: "17:00", bartenderEndTime: "20:00" });
    expect(early?.code).toBe("outside_window");
    expect(early?.message).toBe("Bartender hours must fall inside your reservation.");
    expect(bartenderHoursProblem({ ...base, bartenderStartTime: "21:00", bartenderEndTime: "23:30" })?.code).toBe("outside_window");
  });

  it("exactly 2 hours touching the window edges is accepted", () => {
    expect(bartenderHoursProblem({ ...base, bartenderStartTime: "18:00", bartenderEndTime: "20:00" })).toBeNull();
    expect(bartenderHoursProblem({ ...base, bartenderStartTime: "21:00", bartenderEndTime: "23:00" })).toBeNull();
  });

  it("daily bookings use the stored full-day window (00:01-23:59)", () => {
    expect(bartenderHoursProblem({ alcoholServed: true, startTime: "00:01", endTime: "23:59", bartenderStartTime: "14:00", bartenderEndTime: "20:00" })).toBeNull();
  });

  it("formats the receipt label", () => {
    expect(formatClock("00:30")).toBe("12:30 AM");
    expect(formatClock("12:00:00")).toBe("12:00 PM");
    expect(bartenderLineLabel("19:00", "22:00", 99)).toBe("OEV Bartender (7:00 PM – 10:00 PM) 3 h × $99");
  });
});

describe("create-checkout rejects alcohol without valid bartender hours", () => {
  const src = read("supabase/functions/create-checkout/index.ts");

  it("checks the stored booking with the shared helper before pricing or charging", () => {
    const check = src.indexOf("bartenderHoursProblem({");
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(src.indexOf("computeBookingPrice(priceInput"));
    expect(check).toBeLessThan(src.indexOf("stripe.checkout.sessions.create"));
    expect(check).toBeLessThan(src.indexOf("claim_booking_slot"));
    expect(src).toMatch(/alcoholServed: booking\.alcohol_served/);
    expect(src).toMatch(/startTime: booking\.start_time/);
    expect(src).toMatch(/error: "BARTENDER_HOURS_INVALID", message: bartenderProblem\.message \}, 409/);
  });

  it("re-prices bartender hours and Bar Setup from the stored booking", () => {
    expect(src).toMatch(/alcoholServed: !!booking\.alcohol_served/);
    expect(src).toMatch(/bartenderStartTime: booking\.bartender_start_time/);
    expect(src).toMatch(/barSetup: !!booking\.bar_setup/);
  });

  it("a tampered bartender_cost is a price mismatch", () => {
    const p = computeBookingPrice(
      { ...EVENING, alcoholServed: true, bartenderStartTime: "19:00", bartenderEndTime: "22:00" },
      RATES,
      null,
    );
    const stored = {
      base_rental: p.baseRental, cleaning_fee: p.cleaningFee, package_cost: 0, optional_services: 0,
      discount_amount: 0, discount_code: null, total_amount: p.total, deposit_amount: p.deposit,
      balance_amount: p.balance, bartender_cost: 99, bar_setup_cost: 0,
    };
    expect(priceMismatches(stored, p)).toContain("bartender_cost");
    expect(priceMismatches({ ...stored, bartender_cost: 297 }, p)).toEqual([]);
  });

  it("a bartender or Bar Setup turned off in Pricing blocks checkout (requiredPriceKeys)", () => {
    const billing = read("supabase/functions/_shared/billing-server.ts");
    expect(billing).toMatch(/if \(b\.alcohol_served\) keys\.push\("bartender"\);/);
    expect(billing).toMatch(/if \(b\.bar_setup\) keys\.push\("bar_setup"\);/);
  });

  it("the booking page validates and stores the same fields", () => {
    const create = read("src/hooks/useCreateBooking.ts");
    expect(create).toMatch(/bartenderHoursProblem\(/);
    expect(create).toMatch(/bar_package: "none"/);
    expect(create).toMatch(/alcohol_served: !!formData\.alcoholServed/);
    expect(create).toMatch(/bartender_cost:/);
    expect(create).toMatch(/bar_setup_cost:/);
    const step = read("src/components/booking/AddOnsStep.tsx");
    expect(step).toMatch(/bartenderHoursProblem\(/);
    expect(step).toContain("Will alcohol be served at your event?");
    expect(step).toContain("Bartender hours");
  });
});

describe("stored booking -> invoice lines and receipt", () => {
  const stored = {
    base_rental: 695, cleaning_fee: 199, package_cost: 0, optional_services: 0,
    discount_amount: 0, discount_code: null, total_amount: 695 + 199 + 297 + 99,
    deposit_amount: 645, balance_amount: 645, package: "none", bar_subtotal: 0, bar_package_label: null,
    bartender_start_time: "19:00:00", bartender_end_time: "22:00:00", bartender_cost: 297, bar_setup_cost: 99,
  };

  it("the bar line carries bartender + setup", () => {
    const lines = invoiceLinesFromStored(stored, null);
    const bar = lines.find((l) => l.key === "bar")!;
    expect(bar.gross).toBe(396);
    expect(lines.reduce((s, l) => s + l.net, 0)).toBe(stored.total_amount);
  });

  it("receipt shows one row per item and the columns still add up", () => {
    const b: InvoiceBooking = {
      ...stored,
      reservation_number: "OEV-TEST01", full_name: "T", email: "t@example.com", event_date: "2027-01-30",
      event_type: "birthday-party", number_of_guests: 40, booking_type: "hourly", start_time: "18:00:00",
      end_time: "23:00:00", processing_fee_pct: 3.75, deposit_fee: null, deposit_total_charged: null,
      balance_fee: null, balance_total_charged: null,
    };
    const m = buildInvoiceModel("deposit", b, null, 3.75, "2026-12-11");
    const labels = m.rows.map((r) => r.label);
    expect(labels).toContain("OEV Bartender (7:00 PM – 10:00 PM) 3 h × $99");
    expect(labels).toContain("Bar Setup");
    expect(m.rows.find((r) => r.label === "Bar Setup")?.gross).toBe(99);
    expect(Math.round(m.rows.reduce((s, r) => s + r.paid, 0) * 100)).toBe(64500);
  });

  it("a legacy per-guest bar keeps its old label", () => {
    expect(barLineParts({ legacyBarSubtotal: 720, legacyBarLabel: "House Beer & Wine" })).toEqual([
      { key: "legacy_bar", label: "Bar Service: House Beer & Wine", amount: 720 },
    ]);
  });
});

describe("Edit services: bartender hours and Bar Setup", () => {
  const booking = (over: Partial<StoredServicesBooking> = {}): StoredServicesBooking => ({
    booking_type: "hourly",
    start_time: "18:00:00",
    end_time: "23:00:00",
    package: "none",
    package_start_time: null,
    package_end_time: null,
    setup_breakdown: false,
    tablecloths: false,
    tablecloth_quantity: 0,
    bar_package: "none",
    bar_guest_count: null,
    bar_subtotal: 0,
    bar_rate_per_guest: 0,
    base_rental: 695,
    cleaning_fee: 199,
    package_cost: 0,
    optional_services: 0,
    discount_amount: 0,
    total_amount: 894,
    taxes_fees: 0,
    ...over,
  });
  const ACTIVE = new Set(["hourly_rate", "cleaning_fee", "deposit_percentage", "processing_fee", "bartender", "bar_setup"]);

  it("normalises alcohol off -> no bartender times", () => {
    const c = normalizeConfig({ alcohol_served: false, bartender_start_time: "19:00", bartender_end_time: "22:00" });
    expect(c.bartender_start_time).toBeNull();
    expect(serviceKeysNeeded(normalizeConfig({ alcohol_served: true, bar_setup: true }))).toEqual(["bartender", "bar_setup"]);
  });

  it("rejects bartender hours under 2 h or outside the event", () => {
    const b = booking();
    const short = normalizeConfig({ ...storedConfig(b), alcohol_served: true, bartender_start_time: "19:00", bartender_end_time: "20:00" });
    expect(servicesConfigError(short, b, ACTIVE, diffServices(storedConfig(b), short))).toBe(BARTENDER_ERRORS.too_short);
    const out = normalizeConfig({ ...storedConfig(b), alcohol_served: true, bartender_start_time: "21:30", bartender_end_time: "23:30" });
    expect(servicesConfigError(out, b, ACTIVE, diffServices(storedConfig(b), out))).toBe(BARTENDER_ERRORS.outside_window);
  });

  it("a bartender turned off in Pricing cannot be added", () => {
    const b = booking();
    const next = normalizeConfig({ ...storedConfig(b), alcohol_served: true, bartender_start_time: "19:00", bartender_end_time: "22:00" });
    const off = new Set(["hourly_rate", "cleaning_fee", "deposit_percentage", "processing_fee"]);
    expect(servicesConfigError(next, b, off, diffServices(storedConfig(b), next))).toMatch(/Turned off in Pricing.*bartender/);
  });

  it("paid booking: adding 3 bartender hours + Bar Setup owes $396", () => {
    const b = booking();
    const next = normalizeConfig({ ...storedConfig(b), alcohol_served: true, bartender_start_time: "19:00", bartender_end_time: "22:00", bar_setup: true });
    const d = computeServicesDelta(b, next, RATES, {}, null);
    expect(d.delta_bartender_cost).toBe(297);
    expect(d.delta_bar_setup_cost).toBe(99);
    expect(d.delta).toBe(396);
    expect(d.bartender_cost).toBe(297);
  });

  it("paid booking: removing the bartender comes off at what was sold", () => {
    const b = booking({ alcohol_served: true, bartender_start_time: "19:00:00", bartender_end_time: "22:00:00", bartender_cost: 225, total_amount: 1119 });
    const next = normalizeConfig({ ...storedConfig(b), alcohol_served: false });
    const d = computeServicesDelta(b, next, RATES, {}, null);
    expect(d.delta).toBe(-225);
    expect(d.bartender_cost).toBe(0);
  });

  it("paid booking whose old window no longer fits the event: old price = what was sold (no inflated delta)", () => {
    // Event moved to 2-6 PM; the stored 7-10 PM window is outside it, so the
    // pricing lib prices the OLD window at 0. Moving it to 3-6 PM (same 3 h)
    // must owe nothing, not another $297.
    const b = booking({
      start_time: "14:00:00", end_time: "18:00:00",
      alcohol_served: true, bartender_start_time: "19:00:00", bartender_end_time: "22:00:00", bartender_cost: 297, total_amount: 1191,
    });
    const next = normalizeConfig({ ...storedConfig(b), alcohol_served: true, bartender_start_time: "15:00", bartender_end_time: "18:00" });
    const d = computeServicesDelta(b, next, RATES, {}, null);
    expect(d.delta_bartender_cost).toBe(0);
    expect(d.bartender_cost).toBe(297);
    const longer = normalizeConfig({ ...storedConfig(b), alcohol_served: true, bartender_start_time: "14:00", bartender_end_time: "18:00" });
    expect(computeServicesDelta(b, longer, RATES, {}, null).delta_bartender_cost).toBe(99);
  });

  it("unpaid booking: full re-price includes the bartender and matches checkout", () => {
    const b = booking();
    const next = normalizeConfig({ ...storedConfig(b), alcohol_served: true, bartender_start_time: "19:00", bartender_end_time: "21:00" });
    const r = computeUnpaidReprice(b, next, RATES, {}, null);
    expect(r.bartender_cost).toBe(198);
    expect(r.total_amount).toBe(894 + 198);
    expect(priceMismatches({ ...r, discount_code: null }, r.price)).toEqual([]);
  });
});

describe("migrations (written, not applied)", () => {
  const schema = read("supabase/migrations/20261211120000_bar_policy_bartender.sql");
  const payroll = read("supabase/migrations/20261211120200_bar_policy_bartender_payroll.sql");

  it("adds the booking columns and refuses alcohol without 2+ bartender hours", () => {
    for (const col of ["alcohol_served boolean NOT NULL DEFAULT false", "bartender_start_time time", "bartender_end_time time",
      "bartender_cost numeric NOT NULL DEFAULT 0", "bar_setup boolean NOT NULL DEFAULT false", "bar_setup_cost numeric NOT NULL DEFAULT 0"]) {
      expect(schema).toContain(`ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS ${col};`);
    }
    expect(schema).toMatch(/bookings_bartender_hours_check[\s\S]*bartender_end_time - bartender_start_time >= interval '2 hours'/);
  });

  it("catalog: bartender per hour + Bar Setup flat, per-guest rows off, legacy columns kept", () => {
    expect(schema).toMatch(/\('service', 'bartender', 'OEV Bartender',[\s\S]*?99\.00, 'per_hour'/);
    expect(schema).toMatch(/\('service', 'bar_setup', 'Bar Setup',[\s\S]*?99\.00, 'flat'/);
    expect(schema).toMatch(/SET is_active = false[\s\S]*WHERE category = 'bar_service'/);
    expect(schema).not.toMatch(/DROP COLUMN/i);
  });

  it("staffing: alcohol served adds the bartender role and clears 'no staff needed'", () => {
    expect(schema).toMatch(/CREATE TRIGGER trg_a_bookings_alcohol_requires_bartender\s+BEFORE INSERT OR UPDATE/);
    expect(schema).toMatch(/NEW\.no_staff_needed := false/);
    expect(schema).toMatch(/ARRAY\['bartender'\]/);
  });

  it("edit services: SQL re-checks the bartender window and adds the new money to the sums", () => {
    expect(schema).toContain("Bartender hours must be at least 2 hours.");
    expect(schema).toContain("Bartender hours must fall inside your reservation.");
    expect(schema).toMatch(/\+ COALESCE\(\(p_amounts->>'bartender_cost'\)::numeric, 0\) \+ COALESCE\(\(p_amounts->>'bar_setup_cost'\)::numeric, 0\), 2\)/);
    expect(schema).toMatch(/\+ COALESCE\(\(p_amounts->>'delta_bartender_cost'\)::numeric, 0\)/);
    expect(schema).toMatch(/bartender_cost = COALESCE\(bartender_cost, 0\) \+ COALESCE\(\(v_review\.details->>'delta_bartender_cost'\)/);
    expect(schema).toMatch(/IF v_pkg_changed OR v_bt_changed THEN/);
  });

  it("revenue and payroll patches are guarded by their anchors", () => {
    expect(schema).toMatch(/populate_booking_revenue_items: discount anchor not found/);
    expect(payroll).toMatch(/package-window anchor not found/);
    expect(payroll).toMatch(/_staff_role_key\(v_assignment\.assignment_role, v_assignment\.assignment_type\) = 'bartender'/);
    // The anchor must exist verbatim in the last full definition in the repo.
    const live = read("supabase/migrations/20261119160000_staff_second_pass.sql");
    expect(live).toContain(`    IF v_hours = 0 AND v_assignment.booking_id IS NOT NULL THEN
      IF v_booking.package_start_time IS NOT NULL AND v_booking.package_end_time IS NOT NULL THEN`);
    const revenue = read("supabase/migrations/20261113180000_phase1b_revenue.sql");
    expect(revenue).toContain("  IF COALESCE(v_b.discount_amount, 0) > 0 THEN");
  });
});

describe("reschedule and reports migrations (written, not applied)", () => {
  const resched = read("supabase/migrations/20261211120300_bar_policy_reschedule.sql");
  const reports = read("supabase/migrations/20261211120400_bar_policy_reports.sql");

  it("reschedule_booking: anchors exist verbatim and exactly once in the last full definition", () => {
    const src = read("supabase/migrations/20261113160000_phase1b_reschedule.sql");
    const start = src.indexOf("CREATE OR REPLACE FUNCTION public.reschedule_booking");
    const body = src.slice(start, src.indexOf("$function$;", start));
    for (const a of [
      "  v_staff_review_id uuid;\nBEGIN\n",
      // The live body has no "Capture old values" comment (applied 12/11).
      "  v_old_values := jsonb_build_object(",
      "    'package_end_time', v_booking.package_end_time::text\n  );",
      "    package_end_time = v_new_pkg_end,\n",
    ]) {
      expect(body.split(a).length - 1).toBe(1);
      expect(resched).toContain(a);
    }
    // The later in-place patch (20261119150000) does not touch these anchors.
    const later = read("supabase/migrations/20261119150000_status_comms_second_pass.sql");
    expect(later).not.toMatch(/v_old_values := jsonb_build_object\(|package_end_time = v_new_pkg_end/);
  });

  it("reschedule_booking: bartender window moves with the event, keeps its length, or the move is refused", () => {
    expect(resched).toMatch(/pg_get_functiondef\('public\.reschedule_booking\(uuid,date,text,text,text,uuid\)'::regprocedure\)/);
    expect(resched).toMatch(/IF position\('bartender_window_outside' IN v_def\) > 0 THEN\s+RETURN; -- already applied/);
    expect(resched).toMatch(/'error', 'bartender_window_outside'/);
    expect(resched).toMatch(/bartender_start_time = v_new_bt_start,\s+bartender_end_time = v_new_bt_end,/);
    // Shift = event start shift, as intervals (no wrap past midnight).
    expect(resched).toMatch(/\(v_booking\.bartender_start_time - time '00:00'\) \+ \(v_bt_rs - v_bt_old_rs\)/);
    expect(resched).toMatch(/\(v_booking\.bartender_end_time - time '00:00'\) \+ \(v_bt_rs - v_bt_old_rs\)/);
    // Daily bookings without times use the full-day window.
    expect(resched).toContain("time '00:01'");
    expect(resched).toContain("time '23:59'");
  });

  it("Generated revenue counts bartender hours and Bar Setup in the bar column", () => {
    expect(reports).toContain(
      "SUM(COALESCE(b.bar_subtotal, 0) + COALESCE(b.bartender_cost, 0) + COALESCE(b.bar_setup_cost, 0)) AS bar_generated",
    );
    // Same body otherwise as the latest definition.
    const prev = read("supabase/migrations/20261119140000_reports_second_pass.sql");
    const fn = (s: string) => {
      const i = s.lastIndexOf("CREATE OR REPLACE FUNCTION public.get_daily_generated_revenue_unchecked");
      return s.slice(i, s.indexOf("$function$;", i));
    };
    expect(fn(reports)).toBe(
      fn(prev).replace(
        "SUM(COALESCE(b.bar_subtotal, 0)) AS bar_generated",
        "SUM(COALESCE(b.bar_subtotal, 0) + COALESCE(b.bartender_cost, 0) + COALESCE(b.bar_setup_cost, 0)) AS bar_generated",
      ),
    );
    const hook = read("src/hooks/useRevenueData.ts");
    expect(hook).toContain("bar_subtotal, bartender_cost, bar_setup_cost,");
    const view = read("src/components/admin/revenue/DailyTotalsView.tsx");
    expect(view).toContain("Number(b.bar_subtotal || 0) + Number(b.bartender_cost || 0) + Number(b.bar_setup_cost || 0)");
  });
});

describe("add-on invoices and the webhook", () => {
  it("create-addon-invoice re-prices bartender hours and Bar Setup and checks the window", () => {
    const src = read("supabase/functions/create-addon-invoice/index.ts");
    expect(src).toMatch(/bartenderHoursProblem\(\{[\s\S]*startTime: invoiceBooking\.start_time/);
    expect(src).toMatch(/pricingMap\["bartender"\]/);
    expect(src).toMatch(/pricingMap\["bar_setup"\]/);
    expect(src).toMatch(/"bartender_start_time",\s+"bartender_end_time",\s+"bar_setup",/);
  });

  it("stripe-webhook copies only the flags and the window, never over ones already on the booking", () => {
    const src = read("supabase/functions/stripe-webhook/index.ts");
    const block = src.slice(src.indexOf("const aiBartenderStart"), src.indexOf("// Insert revenue line items for the rest"));
    expect(block).not.toMatch(/bartender_cost/);
    // Conditional updates: a window / Bar Setup already sold is never overwritten.
    expect(block).toMatch(/update\(\{ alcohol_served: true, bartender_start_time: aiBartenderStart, bartender_end_time: aiBartenderEnd \}\)[\s\S]*?\.eq\("alcohol_served", false\)\s*\.select\("id"\)/);
    expect(block).toMatch(/update\(\{ bar_setup: true \}\)[\s\S]*?\.eq\("bar_setup", false\)\s*\.select\("id"\)/);
    // Errors and "already there" both reach the office: booking_events + billing alert.
    expect(block).toMatch(/if \(btError\)[\s\S]*?flagProblem\("addon_bar_propagation_failed"/);
    expect(block).toMatch(/if \(bsError\)[\s\S]*?flagProblem\("addon_bar_propagation_failed"/);
    expect(block.match(/flagProblem\("addon_bar_already_on_booking"/g)).toHaveLength(2);
    expect(block).toMatch(/const flagProblem = async[\s\S]*?if \(evErr\)[\s\S]*?await sendBillingAlert\(subject/);
  });

  it("stripe-webhook passes the bar fields to both confirmation emails", () => {
    const src = read("supabase/functions/stripe-webhook/index.ts");
    for (const f of ["alcohol_served", "bartender_start_time", "bartender_end_time", "bartender_cost", "bar_setup", "bar_setup_cost"]) {
      expect(src.match(new RegExp(`              ${f}: data\\.${f},`, "g"))).toHaveLength(2);
    }
  });

  it("create-addon-invoice refuses (409) bartender hours or Bar Setup the booking already has", () => {
    const src = read("supabase/functions/create-addon-invoice/index.ts");
    expect(src).toMatch(/\.select\("email, full_name, event_date, reservation_number, start_time, end_time, alcohol_served, bar_setup"\)/);
    const bt = src.indexOf("if (hasBartender && invoiceBooking.alcohol_served === true)");
    const bs = src.indexOf("if (invBarSetup && invoiceBooking.bar_setup === true)");
    expect(bt).toBeGreaterThan(0);
    expect(bs).toBeGreaterThan(0);
    // Before any pricing or Stripe call.
    expect(bt).toBeLessThan(src.indexOf("stripe.checkout.sessions.create"));
    expect(bs).toBeLessThan(src.indexOf("stripe.checkout.sessions.create"));
    expect(src).toContain('"This booking already has bartender hours. Change them with Edit services. No link was sent." }),\n        { status: 409');
    expect(src).toContain('"This booking already has Bar Setup. Change it with Edit services. No link was sent." }),\n        { status: 409');
  });
});
