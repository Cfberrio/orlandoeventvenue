// Money-free staff booking data (OEV Ops app, phase 1).
// Shapes returned by the get_staff_bookings / get_staff_booking_detail RPCs
// (supabase/migrations/20261130180000_staff_booking_rpcs.sql) and the merge of
// the booking row with its paid add-on invoices.

import { normalizeProductionSurvey, normalizeReview } from "@/lib/productionSurvey";
import { higherPackage, packageIncludes, getPackage, type PackageKey } from "./packageCatalog";
import type { PrepSources } from "./tableclothPrep";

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
  bar_package: string | null;
  bar_package_label: string | null;
  bar_guest_count: number | null;
  bar_customer_contacted: boolean | null;
  bar_client_phone_released: boolean | null;
  assignment_id: string;
  assignment_role: string;
  assignment_type: string | null;
  assignment_status: string | null;
  response_status: string | null;
  response_due_at: string | null;
  customer_contact_due_at: string | null;
  customer_contacted: boolean | null;
  scheduled_date: string | null;
  scheduled_start_time: string | null;
  scheduled_end_time: string | null;
  /** Tablecloths / setup sources, service fields only (20261202120000). Older payloads omit it. */
  prep?: PrepSources | null;
}

export interface StaffPaidAddon {
  package: string | null;
  package_start_time: string | null;
  package_end_time: string | null;
  setup_breakdown: boolean | null;
  tablecloths: boolean | null;
  tablecloth_quantity: number | null;
  /** Since 20261202120000. */
  tablecloth_color?: string | null;
  bar_package: string | null;
  bar_package_label: string | null;
  bar_guest_count: number | null;
  paid_at: string | null;
}

/** Add-on invoice not paid yet: service fields only, never money. */
export type StaffPendingAddon = Omit<StaffPaidAddon, "paid_at"> & { created_at: string | null };

/** A prep item cleaning staff ticked (booking_prep_checks). */
export interface StaffPrepCheck {
  item: string;
  done_at: string | null;
  done_by: string | null;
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
    tablecloth_color: string | null;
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
  /** Since 20261202120000; older payloads omit them. */
  pending_addons?: StaffPendingAddon[];
  prep_checks?: StaffPrepCheck[];
  /** Since 20261207120000 (Live Workshop survey, 1dfqjx6y5d8). */
  production_survey?: unknown;
  can_review_production?: boolean;
  /** Only sent to Production assignees (it carries a price). */
  production_review?: unknown;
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

/**
 * One row of the staff list/schedule, in the shape the /staff pages use
 * (booking fields + the caller's assignment). Phase 3b: built from
 * get_staff_bookings, so it carries no money column.
 */
export interface StaffAssignedBooking {
  id: string;
  reservation_number: string | null;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  booking_type: string;
  event_type: string;
  number_of_guests: number;
  full_name: string;
  package: string;
  package_start_time: string | null;
  package_end_time: string | null;
  lifecycle_status: string;
  bar_package: string | null;
  bar_package_label: string | null;
  bar_guest_count: number | null;
  bar_customer_contacted: boolean | null;
  bar_client_phone_released: boolean | null;
  assignment_id: string;
  assignment_role: string;
  assignment_type: string | null;
  response_status: string | null;
  response_due_at: string | null;
  customer_contact_due_at: string | null;
  customer_contacted: boolean | null;
  scheduled_start_time: string | null;
  scheduled_end_time: string | null;
  prep: PrepSources | null;
}

export function toStaffAssignedBooking(row: StaffBookingListItem): StaffAssignedBooking {
  return {
    id: row.booking_id,
    reservation_number: row.reservation_number,
    event_date: row.event_date,
    start_time: row.start_time,
    end_time: row.end_time,
    booking_type: row.booking_type,
    event_type: row.event_type,
    number_of_guests: row.number_of_guests,
    full_name: row.full_name,
    package: row.package,
    package_start_time: row.package_start_time,
    package_end_time: row.package_end_time,
    lifecycle_status: row.lifecycle_status,
    bar_package: row.bar_package,
    bar_package_label: row.bar_package_label,
    bar_guest_count: row.bar_guest_count,
    bar_customer_contacted: row.bar_customer_contacted,
    bar_client_phone_released: row.bar_client_phone_released,
    assignment_id: row.assignment_id,
    assignment_role: row.assignment_role,
    assignment_type: row.assignment_type,
    response_status: row.response_status,
    response_due_at: row.response_due_at,
    customer_contact_due_at: row.customer_contact_due_at,
    customer_contacted: row.customer_contacted,
    scheduled_start_time: row.scheduled_start_time,
    scheduled_end_time: row.scheduled_end_time,
    prep: row.prep ?? null,
  };
}

/**
 * get_staff_booking_detail flattened into the shape the booking detail page
 * and the cleaning report form use. Built field by field from the RPC, so a
 * money column can never ride along.
 */
const STAFF_DETAIL_BOOKING_KEYS = [
  "id", "reservation_number", "event_date", "start_time", "end_time", "booking_type", "booking_origin",
  "event_type", "event_type_other", "number_of_guests", "lifecycle_status", "full_name", "company", "email",
  "phone", "client_notes", "internal_notes", "package", "package_start_time", "package_end_time",
  "setup_breakdown", "tablecloths", "tablecloth_quantity", "tablecloth_color", "beer_wine_service", "bar_package",
  "bar_package_label", "bar_guest_count", "bar_client_phone_released", "bar_customer_contacted",
  "bar_customer_contacted_at", "bar_internal_notes",
] as const satisfies ReadonlyArray<keyof StaffBookingDetail["booking"]>;

type StaffDetailBooking = Pick<StaffBookingDetail["booking"], (typeof STAFF_DETAIL_BOOKING_KEYS)[number]>;

export function flattenStaffBookingDetail(detail: StaffBookingDetail) {
  const { booking: b, assignment: a } = detail;
  // Copy only the listed keys: anything else in the payload is dropped.
  const booking = Object.fromEntries(STAFF_DETAIL_BOOKING_KEYS.map((k) => [k, b[k] ?? null])) as StaffDetailBooking;
  return {
    ...booking,
    assignment_id: a.id,
    assignment_role: a.assignment_role,
    assignment_type: a.assignment_type,
    assignment_status: a.status,
    assignment_response_status: a.response_status,
    assignment_customer_contacted: a.customer_contacted ?? false,
    assignment_customer_contacted_at: a.customer_contacted_at,
    assignment_customer_contact_due_at: a.customer_contact_due_at,
    assignment_tasks: a.tasks ?? [],
    scheduled_start_time: a.scheduled_start_time,
    scheduled_end_time: a.scheduled_end_time,
    team: detail.team ?? [],
    paid_addons: detail.paid_addons ?? [],
    pending_addons: detail.pending_addons ?? [],
    prep_checks: detail.prep_checks ?? [],
    production_survey: normalizeProductionSurvey(detail.production_survey),
    can_review_production: detail.can_review_production === true,
    production_review: normalizeReview(detail.production_review),
  };
}

export type StaffBookingView = ReturnType<typeof flattenStaffBookingDetail>;
