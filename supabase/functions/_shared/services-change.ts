// E-1 (ClickUp 86e40ach2): price a change of services on an existing website
// booking with the shared calculator (booking-pricing.ts). Pure; tested in
// _tests/services-change.test.ts. The database (admin_apply_booking_services)
// stores the result and re-checks that it adds up.
//
// Two situations:
//   * unpaid website booking -> the whole booking is re-priced from the live
//     catalog, exactly as create-checkout will re-price it before charging.
//   * anything already paid  -> only the DIFFERENCE is computed. Old and new
//     services are priced with the same (live) rates, so a line that did not
//     change never moves even if the catalog price changed since the sale; a
//     service removed entirely comes off at exactly what was charged for it.
//     The difference goes to the office for a decision (never auto-charged or
//     auto-refunded).

import {
  bartenderHoursProblem,
  computeBookingPrice,
  fromCents,
  toCents,
  type BookingPrice,
  type BookingType,
  type CouponTerms,
  type DiscountKind,
  type DiscountTarget,
  type PackageKey,
  type PricingRates,
} from "./booking-pricing.ts";
import { packageWindowError } from "./package-window.ts";

export const BAR_PACKAGES = ["house_beer_wine", "essential_bar", "signature_bar", "bespoke_bar"] as const;
export type BarKey = "none" | (typeof BAR_PACKAGES)[number];
const PACKAGES: PackageKey[] = ["none", "basic", "led", "workshop"];

export interface ServicesConfig {
  package: PackageKey;
  package_start_time: string | null;
  package_end_time: string | null;
  setup_breakdown: boolean;
  tablecloths: boolean;
  tablecloth_quantity: number;
  bar_package: BarKey;
  bar_guest_count: number | null;
  /** 2026-12 bar policy: alcohol served -> OEV bartender hours. */
  alcohol_served: boolean;
  bartender_start_time: string | null;
  bartender_end_time: string | null;
  bar_setup: boolean;
}

export interface StoredServicesBooking {
  booking_type: BookingType;
  start_time: string | null;
  end_time: string | null;
  package: string | null;
  package_start_time: string | null;
  package_end_time: string | null;
  setup_breakdown: boolean | null;
  tablecloths: boolean | null;
  tablecloth_quantity: number | null;
  bar_package: string | null;
  bar_guest_count: number | null;
  bar_subtotal: number | string | null;
  bar_rate_per_guest: number | string | null;
  base_rental: number | string | null;
  cleaning_fee: number | string | null;
  package_cost: number | string | null;
  optional_services: number | string | null;
  discount_amount: number | string | null;
  total_amount: number | string | null;
  taxes_fees?: number | string | null;
  alcohol_served?: boolean | null;
  bartender_start_time?: string | null;
  bartender_end_time?: string | null;
  bartender_cost?: number | string | null;
  bar_setup?: boolean | null;
  bar_setup_cost?: number | string | null;
}

export interface BarRate {
  rate: number;
  label: string;
}

/** The discount the booking was sold with (from its latest price snapshot). */
export interface SoldDiscount {
  type: DiscountKind;
  value: number;
  applies_to: DiscountTarget;
}

const hhmm = (t: string | null | undefined): string | null => (t ? String(t).slice(0, 5) : null);
const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Clean a requested config: impossible combinations collapse to "none". */
export function normalizeConfig(raw: Partial<Record<keyof ServicesConfig, unknown>>): ServicesConfig {
  const pkg = PACKAGES.includes(raw.package as PackageKey) ? (raw.package as PackageKey) : "none";
  const qty = Math.trunc(num(raw.tablecloth_quantity));
  const tablecloths = raw.tablecloths === true && qty > 0;
  const bar = (BAR_PACKAGES as readonly string[]).includes(String(raw.bar_package)) ? (raw.bar_package as BarKey) : "none";
  const guests = bar === "none" || raw.bar_guest_count == null || raw.bar_guest_count === "" ? null : Math.trunc(num(raw.bar_guest_count));
  const alcohol = raw.alcohol_served === true;
  return {
    package: pkg,
    package_start_time: pkg === "none" ? null : hhmm(raw.package_start_time as string | null),
    package_end_time: pkg === "none" ? null : hhmm(raw.package_end_time as string | null),
    setup_breakdown: raw.setup_breakdown === true,
    tablecloths,
    tablecloth_quantity: tablecloths ? qty : 0,
    bar_package: bar,
    bar_guest_count: guests,
    alcohol_served: alcohol,
    bartender_start_time: alcohol ? hhmm(raw.bartender_start_time as string | null) : null,
    bartender_end_time: alcohol ? hhmm(raw.bartender_end_time as string | null) : null,
    bar_setup: raw.bar_setup === true,
  };
}

/** The services currently stored on a booking, in the same normalised form. */
export function storedConfig(b: StoredServicesBooking): ServicesConfig {
  return normalizeConfig({
    package: b.package ?? "none",
    package_start_time: b.package_start_time,
    package_end_time: b.package_end_time,
    setup_breakdown: !!b.setup_breakdown,
    tablecloths: !!b.tablecloths,
    tablecloth_quantity: b.tablecloth_quantity ?? 0,
    bar_package: b.bar_package ?? "none",
    bar_guest_count: b.bar_guest_count,
    alcohol_served: !!b.alcohol_served,
    bartender_start_time: b.bartender_start_time ?? null,
    bartender_end_time: b.bartender_end_time ?? null,
    bar_setup: !!b.bar_setup,
  });
}

export interface ServicesDiff {
  packageChanged: boolean;
  addOnsChanged: boolean;
  barChanged: boolean;
  bartenderChanged: boolean;
  barSetupChanged: boolean;
  any: boolean;
}

export function diffServices(oldC: ServicesConfig, newC: ServicesConfig): ServicesDiff {
  const packageChanged =
    oldC.package !== newC.package ||
    (newC.package !== "none" &&
      (oldC.package_start_time !== newC.package_start_time || oldC.package_end_time !== newC.package_end_time));
  const addOnsChanged =
    oldC.setup_breakdown !== newC.setup_breakdown ||
    oldC.tablecloths !== newC.tablecloths ||
    oldC.tablecloth_quantity !== newC.tablecloth_quantity;
  const barChanged =
    oldC.bar_package !== newC.bar_package ||
    (newC.bar_package !== "none" && oldC.bar_guest_count !== newC.bar_guest_count);
  const bartenderChanged =
    oldC.alcohol_served !== newC.alcohol_served ||
    (newC.alcohol_served &&
      (oldC.bartender_start_time !== newC.bartender_start_time || oldC.bartender_end_time !== newC.bartender_end_time));
  const barSetupChanged = oldC.bar_setup !== newC.bar_setup;
  return {
    packageChanged,
    addOnsChanged,
    barChanged,
    bartenderChanged,
    barSetupChanged,
    any: packageChanged || addOnsChanged || barChanged || bartenderChanged || barSetupChanged,
  };
}

/** Same rounding as trg_sync_booking_bar_service_fields: round(guests * rate, 2). */
export function barSubtotalFor(config: ServicesConfig, barRates: Record<string, BarRate>): number {
  if (config.bar_package === "none") return 0;
  const rate = barRates[config.bar_package]?.rate ?? 0;
  return fromCents(toCents(rate * (config.bar_guest_count ?? 0)));
}

/** Catalog keys a config needs to be active (mirrors requiredPriceKeys). */
export function serviceKeysNeeded(config: ServicesConfig): string[] {
  const keys: string[] = [];
  if (config.package !== "none") keys.push(`package_${config.package}`);
  if (config.setup_breakdown) keys.push("setup_breakdown");
  if (config.tablecloths && config.tablecloth_quantity > 0) keys.push("tablecloth_rental");
  if (config.bar_package !== "none") keys.push(config.bar_package);
  if (config.alcohol_served) keys.push("bartender");
  if (config.bar_setup) keys.push("bar_setup");
  return keys;
}

/** Validation shared by preview and apply. null when the config can be saved. */
export function servicesConfigError(
  config: ServicesConfig,
  booking: Pick<StoredServicesBooking, "start_time" | "end_time">,
  activeKeys: Set<string>,
  changed: ServicesDiff,
): string | null {
  const windowError = packageWindowError(
    { package: config.package, packageStartTime: config.package_start_time, packageEndTime: config.package_end_time },
    { startTime: booking.start_time, endTime: booking.end_time },
  );
  if (windowError) return windowError;
  if (config.bar_package !== "none" && !(config.bar_guest_count && config.bar_guest_count >= 1 && config.bar_guest_count <= 1000)) {
    return "Bar service needs a guest count between 1 and 1000.";
  }
  const bartender = bartenderHoursProblem({
    alcoholServed: config.alcohol_served,
    bartenderStartTime: config.bartender_start_time,
    bartenderEndTime: config.bartender_end_time,
    startTime: booking.start_time,
    endTime: booking.end_time,
  });
  if (bartender) return bartender.message;
  if (config.tablecloth_quantity > 10) return "Tablecloths are limited to 10.";
  // Only what changes needs a live price; an unchanged service keeps its sold price.
  const needed: string[] = [];
  if (changed.packageChanged && config.package !== "none") needed.push(`package_${config.package}`);
  if (changed.addOnsChanged) {
    if (config.setup_breakdown) needed.push("setup_breakdown");
    if (config.tablecloths) needed.push("tablecloth_rental");
  }
  if (changed.barChanged && config.bar_package !== "none") needed.push(config.bar_package);
  if (changed.bartenderChanged && config.alcohol_served) needed.push("bartender");
  if (changed.barSetupChanged && config.bar_setup) needed.push("bar_setup");
  const missing = needed.filter((k) => !activeKeys.has(k));
  if (missing.length > 0) return `Turned off in Pricing (no live price): ${missing.join(", ")}.`;
  return null;
}

function priceInput(b: StoredServicesBooking, c: ServicesConfig, barSubtotal: number) {
  return {
    bookingType: b.booking_type,
    startTime: b.start_time,
    endTime: b.end_time,
    package: c.package,
    packageStartTime: c.package_start_time,
    packageEndTime: c.package_end_time,
    setupBreakdown: c.setup_breakdown,
    tablecloths: c.tablecloths,
    tableclothQuantity: c.tablecloth_quantity,
    barSubtotal,
    alcoholServed: c.alcohol_served,
    bartenderStartTime: c.bartender_start_time,
    bartenderEndTime: c.bartender_end_time,
    barSetup: c.bar_setup,
  };
}

function soldCoupon(d: SoldDiscount | null): CouponTerms | null {
  if (!d || !(Number(d.value) > 0)) return null;
  return {
    code: "SOLD",
    discount_type: d.type,
    discount_value: Number(d.value),
    applies_to: d.applies_to === "total" ? "total" : "base_rental",
    applies_to_hourly: true,
    applies_to_daily: true,
  };
}

export interface ServicesDelta {
  old_total: number;
  new_total: number;
  delta: number;
  delta_package_cost: number;
  delta_optional_services: number;
  delta_bar_subtotal: number;
  delta_bartender_cost: number;
  delta_bar_setup_cost: number;
  delta_discount: number;
  /** New values of the money columns if the difference is applied. */
  package_cost: number;
  optional_services: number;
  bar_subtotal: number;
  bartender_cost: number;
  bar_setup_cost: number;
  bar_rate_per_guest: number;
  bar_package_label: string | null;
  discount_amount: number;
  lines: Array<{
    key: "package" | "add_ons" | "bar" | "bartender" | "bar_setup" | "discount";
    label: string;
    old: number;
    new: number;
  }>;
}

/**
 * Difference for a booking that is already (partly) paid. Line by line:
 *  - unchanged -> stays at what was stored;
 *  - removed entirely -> 0 (comes off at exactly what was charged);
 *  - other package -> the new package in full at today's rate;
 *  - same package, other hours -> stored + (new - old) at today's rates, never < 0.
 * The bar is priced like the database trigger (today's rate x guests).
 */
export function computeServicesDelta(
  booking: StoredServicesBooking,
  next: ServicesConfig,
  rates: PricingRates,
  barRates: Record<string, BarRate>,
  sold: SoldDiscount | null,
): ServicesDelta {
  const prev = storedConfig(booking);
  const diff = diffServices(prev, next);
  const coupon = soldCoupon(sold);

  const storedPkg = toCents(num(booking.package_cost));
  const storedAdd = toCents(num(booking.optional_services));
  const storedBar = toCents(num(booking.bar_subtotal));
  const storedDisc = toCents(num(booking.discount_amount));
  const storedBartender = toCents(num(booking.bartender_cost));
  const storedSetup = toCents(num(booking.bar_setup_cost));

  const newBar = diff.barChanged ? toCents(barSubtotalFor(next, barRates)) : storedBar;

  const oldP: BookingPrice = computeBookingPrice(priceInput(booking, prev, fromCents(storedBar)), rates, coupon);
  const newP: BookingPrice = computeBookingPrice(priceInput(booking, next, fromCents(newBar)), rates, coupon);

  let pkg = storedPkg;
  if (diff.packageChanged) {
    if (next.package === "none") {
      pkg = 0;
    } else if (next.package !== prev.package) {
      // Another package: the old one comes off at what was charged and the
      // new one is priced in full at today's rate (same as remove + add).
      pkg = toCents(newP.packageCost);
    } else {
      // Same package, other hours: move by the difference at today's rate.
      pkg = Math.max(0, storedPkg + toCents(newP.packageCost) - toCents(oldP.packageCost));
    }
  }
  let add = storedAdd;
  if (diff.addOnsChanged) {
    const none = !next.setup_breakdown && !next.tablecloths;
    add = none ? 0 : Math.max(0, storedAdd + toCents(newP.optionalServices) - toCents(oldP.optionalServices));
  }

  // Bartender hours: unchanged -> as sold; removed -> 0; added -> today's
  // price; other hours -> sold + (new - old) at today's rate, never < 0.
  let bartender = storedBartender;
  if (diff.bartenderChanged) {
    if (!next.alcohol_served) bartender = 0;
    else if (!prev.alcohol_served) bartender = toCents(newP.bartenderCost);
    else {
      // The stored window can be invalid now (e.g. the event hours moved and
      // it no longer sits inside them): the pricing lib then prices it at 0,
      // which would charge the new hours in full on top of what was sold.
      // Use what was sold as the old price instead.
      const oldInvalid = bartenderHoursProblem(priceInput(booking, prev, fromCents(storedBar))) !== null;
      const oldBartender = oldInvalid ? storedBartender : toCents(oldP.bartenderCost);
      bartender = Math.max(0, storedBartender + toCents(newP.bartenderCost) - oldBartender);
    }
  }
  let setup = storedSetup;
  if (diff.barSetupChanged) setup = next.bar_setup ? toCents(newP.barSetupCost) : 0;

  // A discount on the base rental does not move with services. A discount on
  // the whole booking follows the change (same terms as sold).
  let disc = storedDisc;
  if (coupon && coupon.applies_to === "total") {
    disc = Math.max(0, storedDisc + toCents(newP.discount?.amount ?? 0) - toCents(oldP.discount?.amount ?? 0));
  }
  const grossNew =
    toCents(num(booking.base_rental)) + toCents(num(booking.cleaning_fee)) + pkg + add + newBar + bartender + setup +
    toCents(num(booking.taxes_fees));
  disc = Math.min(disc, Math.max(0, grossNew));

  const dPkg = pkg - storedPkg;
  const dAdd = add - storedAdd;
  const dBar = newBar - storedBar;
  const dBartender = bartender - storedBartender;
  const dSetup = setup - storedSetup;
  const dDisc = disc - storedDisc;
  const delta = dPkg + dAdd + dBar + dBartender + dSetup - dDisc;
  const oldTotal = toCents(num(booking.total_amount));

  const barRate = next.bar_package === "none"
    ? 0
    : diff.barChanged ? barRates[next.bar_package]?.rate ?? 0 : num(booking.bar_rate_per_guest);

  return {
    old_total: fromCents(oldTotal),
    new_total: fromCents(oldTotal + delta),
    delta: fromCents(delta),
    delta_package_cost: fromCents(dPkg),
    delta_optional_services: fromCents(dAdd),
    delta_bar_subtotal: fromCents(dBar),
    delta_bartender_cost: fromCents(dBartender),
    delta_bar_setup_cost: fromCents(dSetup),
    delta_discount: fromCents(dDisc),
    package_cost: fromCents(pkg),
    optional_services: fromCents(add),
    bar_subtotal: fromCents(newBar),
    bartender_cost: fromCents(bartender),
    bar_setup_cost: fromCents(setup),
    bar_rate_per_guest: barRate,
    bar_package_label: next.bar_package === "none" ? null : barRates[next.bar_package]?.label ?? null,
    discount_amount: fromCents(disc),
    lines: [
      { key: "package", label: "Production package", old: fromCents(storedPkg), new: fromCents(pkg) },
      { key: "add_ons", label: "Setup & tablecloths", old: fromCents(storedAdd), new: fromCents(add) },
      { key: "bar", label: "Bar service", old: fromCents(storedBar), new: fromCents(newBar) },
      { key: "bartender", label: "OEV Bartender", old: fromCents(storedBartender), new: fromCents(bartender) },
      { key: "bar_setup", label: "Bar Setup", old: fromCents(storedSetup), new: fromCents(setup) },
      { key: "discount", label: "Discount", old: fromCents(storedDisc), new: fromCents(disc) },
    ],
  };
}

export interface UnpaidReprice {
  base_rental: number;
  cleaning_fee: number;
  package_cost: number;
  optional_services: number;
  bar_subtotal: number;
  bartender_cost: number;
  bar_setup_cost: number;
  discount_amount: number;
  total_amount: number;
  deposit_amount: number;
  balance_amount: number;
  old_total: number;
  delta: number;
  price: BookingPrice;
}

/**
 * Unpaid website booking: the full price from the live catalog, i.e. exactly
 * what create-checkout will compute (and compare against) before charging.
 * `coupon` must be the booking's live coupon, already checked usable.
 */
export function computeUnpaidReprice(
  booking: StoredServicesBooking,
  next: ServicesConfig,
  rates: PricingRates,
  barRates: Record<string, BarRate>,
  coupon: CouponTerms | null,
): UnpaidReprice {
  // An unchanged bar keeps its stored subtotal: create-checkout prices the
  // stored bar_subtotal, it does not re-rate the bar.
  const barChanged = diffServices(storedConfig(booking), next).barChanged;
  const bar = barChanged ? barSubtotalFor(next, barRates) : num(booking.bar_subtotal);
  const price = computeBookingPrice(priceInput(booking, next, bar), rates, coupon);
  const oldTotal = num(booking.total_amount);
  return {
    base_rental: price.baseRental,
    cleaning_fee: price.cleaningFee,
    package_cost: price.packageCost,
    optional_services: price.optionalServices,
    bar_subtotal: price.barSubtotal,
    bartender_cost: price.bartenderCost,
    bar_setup_cost: price.barSetupCost,
    discount_amount: price.discount?.amount ?? 0,
    total_amount: price.total,
    deposit_amount: price.deposit,
    balance_amount: price.balance,
    old_total: oldTotal,
    delta: fromCents(toCents(price.total) - toCents(oldTotal)),
    price,
  };
}

/** Which flow a booking takes; null when its services cannot be edited here. */
export function servicesEditMode(b: {
  booking_origin?: string | null;
  status?: string | null;
  lifecycle_status?: string | null;
  payment_status?: string | null;
  deposit_paid_at?: string | null;
  balance_paid_at?: string | null;
}): { mode: "unpaid_reprice" | "review" } | { mode: null; reason: string } {
  if (b.status === "cancelled" || b.lifecycle_status === "cancelled") return { mode: null, reason: "The booking is cancelled." };
  if (b.payment_status === "refunded") return { mode: null, reason: "The booking was refunded." };
  if ((b.booking_origin ?? "website") !== "website") {
    return { mode: null, reason: "Only website bookings are priced from the catalog. Use Configure Production for internal and external bookings." };
  }
  if (b.payment_status === "pending" && !b.deposit_paid_at && !b.balance_paid_at) return { mode: "unpaid_reprice" };
  return { mode: "review" };
}
