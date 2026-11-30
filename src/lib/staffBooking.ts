// Money-free staff booking data (OEV Ops app, phase 1).
// Shapes returned by the get_staff_bookings / get_staff_booking_detail RPCs
// (supabase/migrations/20261130180000_staff_booking_rpcs.sql) and the merge of
// the booking row with its paid add-on invoices.

import { higherPackage, packageIncludes, getPackage, type PackageKey } from "./packageCatalog";

/**
 * Columns staff must never receive. The contract test checks the RPC
 * migration against this list; keep it in sync when bookings grows.
 */
export const STAFF_FORBIDDEN_BOOKING_COLUMNS = [
  "base_rental", "cleaning_fee", "package_cost", "taxes_fees", "total_amount",
  "optional_services", "optional_services_cost",
  "deposit_amount", "deposit_fee", "deposit_paid_at", "deposit_total_charged",
  "balance_amount", "balance_fee", "balance_paid_at", "balance_total_charged",
  "balance_payment_url", "balance_session_id", "balance_link_expires_at",
  "discount_amount", "discount_code", "processing_fee", "processing_fee_pct",
  "bar_rate_per_guest", "bar_subtotal",
  "stripe_payment_intent_id", "stripe_session_id", "payment_status", "payment_url",
  "total_charged", "line_items",
  "hourly_rate", "payroll_type", "pay_override_amount", "pay_override_mode",
  "pay_override_reason", "pay_override_at", "pay_override_by", "hours_worked",
  "celebration_surcharge",
  "signature", "signer_name", "initials", "license_front_path", "license_back_path",
  "ip_address", "user_agent",
] as const;

export interface StaffBookingListItem {
  booking_id: string;
  reservation_number: string | null;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  booking_type: string;
  event_type: string;
  event_type_other: string | null;
  number_of_guests: number;
  full_name: string;
  company: string | null;
  lifecycle_status: string;
  package: string;
  package_start_time: string | null;
  package_end_time: string | null;
  assignment_id: string;
  assignment_role: string;
  assignment_type: string | null;
  assignment_status: string | null;
  response_status: string | null;
  scheduled_date: string | null;
  scheduled_start_time: string | null;
  scheduled_end_time: string | null;
}

export interface StaffPaidAddon {
  package: string | null;
  package_start_time: string | null;
  package_end_time: string | null;
  setup_breakdown: boolean | null;
  tablecloths: boolean | null;
  tablecloth_quantity: number | null;
  bar_package: string | null;
  bar_package_label: string | null;
  bar_guest_count: number | null;
  paid_at: string | null;
}

export interface StaffBookingDetail {
  booking: {
    id: string;
    reservation_number: string | null;
    event_date: string;
    start_time: string | null;
    end_time: string | null;
    booking_type: string;
    booking_origin: string;
    event_type: string;
    event_type_other: string | null;
    number_of_guests: number;
    lifecycle_status: string;
    full_name: string;
    company: string | null;
    email: string;
    phone: string;
    client_notes: string | null;
    internal_notes: unknown;
    package: string;
    package_start_time: string | null;
    package_end_time: string | null;
    setup_breakdown: boolean;
    tablecloths: boolean;
    tablecloth_quantity: number;
    beer_wine_service: boolean;
    bar_package: string;
    bar_package_label: string | null;
    bar_guest_count: number | null;
    bar_client_phone_released: boolean;
    bar_customer_contacted: boolean;
    bar_customer_contacted_at: string | null;
    bar_internal_notes: string | null;
  };
  assignment: {
    id: string;
    assignment_role: string;
    assignment_type: string | null;
    status: string | null;
    response_status: string | null;
    scheduled_date: string | null;
    scheduled_start_time: string | null;
    scheduled_end_time: string | null;
    tasks: Array<{ id: string; name: string; completed: boolean }> | null;
    customer_contact_due_at: string | null;
    customer_contacted: boolean;
    customer_contacted_at: string | null;
  };
  team: Array<{ full_name: string; staff_role: string; assignment_role: string; is_me: boolean }>;
  paid_addons: StaffPaidAddon[];
}

export interface StaffPackageWindow {
  key: PackageKey;
  start: string | null;
  end: string | null;
}

export interface StaffServices {
  /**
   * Highest tier bought (what the A/V setup must cover) plus every purchased
   * window: packages are sold by the hour, so a booking can hold Basic 18-20
   * and a paid add-on Basic 20-22.
   */
  package: { key: PackageKey; name: string; includes: string[]; windows: StaffPackageWindow[] } | null;
  setupBreakdown: boolean;
  tablecloths: number;
  bar: { label: string; guests: number | null } | null;
}

const isRealBar = (pkg: string | null | undefined) => !!pkg && pkg !== "none";

/**
 * What the client actually has: the booking row plus every paid add-on
 * invoice. Paying an add-on does not update the booking row, so reading the
 * booking alone can say "no package" when the client bought one later.
 */
export function mergeStaffServices(
  booking: Pick<StaffBookingDetail["booking"],
    "package" | "package_start_time" | "package_end_time" | "setup_breakdown" |
    "tablecloths" | "tablecloth_quantity" | "bar_package" | "bar_package_label" | "bar_guest_count">,
  paidAddons: StaffPaidAddon[] = [],
): StaffServices {
  let pkgKey = higherPackage(booking.package, null);
  const windows: StaffPackageWindow[] = pkgKey
    ? [{ key: pkgKey, start: booking.package_start_time, end: booking.package_end_time }]
    : [];
  let setupBreakdown = !!booking.setup_breakdown;
  let tablecloths = booking.tablecloths ? Number(booking.tablecloth_quantity) || 0 : 0;
  let bar: StaffServices["bar"] = isRealBar(booking.bar_package)
    ? { label: booking.bar_package_label || booking.bar_package, guests: booking.bar_guest_count }
    : null;

  for (const addon of paidAddons) {
    const addonKey = higherPackage(addon.package, null);
    if (addonKey) {
      windows.push({ key: addonKey, start: addon.package_start_time, end: addon.package_end_time });
      pkgKey = higherPackage(pkgKey, addonKey);
    }
    if (addon.setup_breakdown) setupBreakdown = true;
    if (addon.tablecloths) tablecloths += Number(addon.tablecloth_quantity) || 0;
    if (isRealBar(addon.bar_package)) {
      bar = { label: addon.bar_package_label || (addon.bar_package as string), guests: addon.bar_guest_count };
    }
  }

  const pkg = pkgKey ? getPackage(pkgKey) : null;
  return {
    package: pkg ? { key: pkg.key, name: pkg.defaultName, includes: packageIncludes(pkg.key), windows } : null,
    setupBreakdown,
    tablecloths,
    bar,
  };
}
