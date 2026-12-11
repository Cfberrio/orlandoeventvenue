// E-1 (ClickUp 86e40ach2): client helpers for "Edit services & bar". The price
// is computed by the edge function update-booking-services; the database
// (admin_apply_booking_services) is the authority on what can be saved.

import { packageWindowError } from "./packageWindow";
import { bartenderHoursProblem } from "./bookingPricing";

export type PackageKey = "none" | "basic" | "led" | "workshop";
export type BarKey = "none" | "house_beer_wine" | "essential_bar" | "signature_bar" | "bespoke_bar";

export interface ServicesForm {
  package: PackageKey;
  package_start_time: string;
  package_end_time: string;
  setup_breakdown: boolean;
  tablecloths: boolean;
  tablecloth_quantity: number;
  bar_package: BarKey;
  bar_guest_count: number | null;
  /** 2026-12 bar policy: alcohol served -> OEV bartender hours. */
  alcohol_served: boolean;
  bartender_start_time: string;
  bartender_end_time: string;
  bar_setup: boolean;
}

export interface BookingServicesRow {
  booking_origin?: string | null;
  status?: string | null;
  lifecycle_status?: string | null;
  payment_status?: string | null;
  deposit_paid_at?: string | null;
  balance_paid_at?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  package?: string | null;
  package_start_time?: string | null;
  package_end_time?: string | null;
  setup_breakdown?: boolean | null;
  tablecloths?: boolean | null;
  tablecloth_quantity?: number | null;
  bar_package?: string | null;
  bar_guest_count?: number | null;
  number_of_guests?: number | null;
  alcohol_served?: boolean | null;
  bartender_start_time?: string | null;
  bartender_end_time?: string | null;
  bar_setup?: boolean | null;
}

const hhmm = (t: string | null | undefined) => (t ? String(t).slice(0, 5) : "");

export function servicesFormFromBooking(b: BookingServicesRow): ServicesForm {
  const pkg = (["basic", "led", "workshop"].includes(String(b.package)) ? b.package : "none") as PackageKey;
  const qty = Number(b.tablecloth_quantity ?? 0);
  const bar = (["house_beer_wine", "essential_bar", "signature_bar", "bespoke_bar"].includes(String(b.bar_package))
    ? b.bar_package
    : "none") as BarKey;
  return {
    package: pkg,
    package_start_time: pkg === "none" ? hhmm(b.start_time) : hhmm(b.package_start_time),
    package_end_time: pkg === "none" ? hhmm(b.end_time) : hhmm(b.package_end_time),
    setup_breakdown: !!b.setup_breakdown,
    tablecloths: !!b.tablecloths && qty > 0,
    tablecloth_quantity: !!b.tablecloths && qty > 0 ? qty : 0,
    bar_package: bar,
    bar_guest_count: bar === "none" ? null : b.bar_guest_count ?? b.number_of_guests ?? null,
    alcohol_served: !!b.alcohol_served,
    bartender_start_time: hhmm(b.bartender_start_time),
    bartender_end_time: hhmm(b.bartender_end_time),
    bar_setup: !!b.bar_setup,
  };
}

/** Why the services of this booking cannot be edited here, or null. Mirrors servicesEditMode. */
export function servicesEditBlockReason(b: BookingServicesRow): string | null {
  if (b.status === "cancelled" || b.lifecycle_status === "cancelled") return "The booking is cancelled.";
  if (b.payment_status === "refunded") return "The booking was refunded.";
  if ((b.booking_origin ?? "website") !== "website") {
    return "Only website bookings are priced from the catalog. Use Configure Production for internal and external bookings.";
  }
  return null;
}

/** True while the guest has not paid anything: the whole booking is re-priced. */
export function isUnpaidWebsiteBooking(b: BookingServicesRow): boolean {
  return b.payment_status === "pending" && !b.deposit_paid_at && !b.balance_paid_at;
}

/** Form problems the office can fix before asking for a price. */
export function servicesFormError(f: ServicesForm, b: BookingServicesRow): string | null {
  const w = packageWindowError(
    { package: f.package, packageStartTime: f.package_start_time, packageEndTime: f.package_end_time },
    { startTime: b.start_time, endTime: b.end_time },
  );
  if (w) return w;
  if (f.tablecloths && !(f.tablecloth_quantity >= 1 && f.tablecloth_quantity <= 10)) return "Tablecloths: enter 1 to 10.";
  if (f.bar_package !== "none" && !(f.bar_guest_count != null && f.bar_guest_count >= 1 && f.bar_guest_count <= 1000)) {
    return "Bar service: enter the guest count (1 to 1000).";
  }
  const bartender = bartenderHoursProblem({
    alcoholServed: f.alcohol_served,
    bartenderStartTime: f.bartender_start_time,
    bartenderEndTime: f.bartender_end_time,
    startTime: b.start_time,
    endTime: b.end_time,
  });
  if (bartender) return bartender.message;
  return null;
}

/** The request body sent to update-booking-services. */
export function servicesPayload(f: ServicesForm) {
  return {
    package: f.package,
    package_start_time: f.package === "none" ? null : f.package_start_time,
    package_end_time: f.package === "none" ? null : f.package_end_time,
    setup_breakdown: f.setup_breakdown,
    tablecloths: f.tablecloths && f.tablecloth_quantity > 0,
    tablecloth_quantity: f.tablecloths ? f.tablecloth_quantity : 0,
    bar_package: f.bar_package,
    bar_guest_count: f.bar_package === "none" ? null : f.bar_guest_count,
    alcohol_served: f.alcohol_served,
    bartender_start_time: f.alcohol_served ? f.bartender_start_time : null,
    bartender_end_time: f.alcohol_served ? f.bartender_end_time : null,
    bar_setup: f.bar_setup,
  };
}

export function describeServicesDelta(delta: number): string {
  if (delta > 0.004) return `Guest owes $${delta.toFixed(2)} more`;
  if (delta < -0.004) return `Credit owed to the guest: $${(-delta).toFixed(2)}`;
  return "No price difference";
}
