// Fictional records for the App Review accounts (see demoBackend.ts). No real
// customer, phone or email: names are invented, phones use the 555-01xx range
// and emails use example.com. Dates are relative to today, so the set never
// goes stale between reviews.

import { orlandoToday } from "@/lib/orlandoDay";

export type DemoRow = Record<string, unknown>;
export type DemoTables = Record<string, DemoRow[]>;

/** Stable ids, so a link or a pushed route keeps working within a session. */
const id = (group: number, n: number) =>
  `de000000-0000-4000-8${String(group).padStart(3, "0")}-${String(n).padStart(12, "0")}`;

export const DEMO_STAFF_ID = id(1, 1);
/** Storage paths that exist only in the demo set. */
export const DEMO_FILE_PREFIX = "oev-demo/";
const POLICY_ID = id(9, 1);

function shift(day: string, days: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

interface Seed {
  n: number;
  day: number;
  name: string;
  company?: string;
  type: string;
  guests: number;
  from: string;
  to: string;
  pkg?: "none" | "basic" | "led" | "workshop";
  stage: string;
  pay: "deposit_paid" | "fully_paid" | "pending";
  origin?: "website" | "internal" | "external";
  cloths?: number;
  color?: string;
  setup?: boolean;
  notes?: string;
}

const SEEDS: Seed[] = [
  { n: 1, day: 0, name: "Avery Collins", company: "Lakeside Learning Co.", type: "training-seminar", guests: 45, from: "09:00", to: "14:00", pkg: "basic", stage: "in_progress", pay: "fully_paid", notes: "Two speakers. Please have both microphones ready at 8:45." },
  { n: 2, day: 2, name: "Morgan Reyes", type: "birthday-party", guests: 70, from: "17:00", to: "23:00", pkg: "led", stage: "pre_event_ready", pay: "fully_paid", cloths: 10, color: "white", setup: true, notes: "Slideshow on the LED wall at 7 PM." },
  { n: 3, day: 5, name: "Casey Whitfield", company: "Orange Grove Realty", type: "networking-mixer", guests: 60, from: "18:00", to: "22:00", pkg: "basic", stage: "confirmed", pay: "deposit_paid", setup: true },
  { n: 4, day: 9, name: "Taylor Brooks", type: "baby-shower", guests: 40, from: "12:00", to: "17:00", pkg: "none", stage: "confirmed", pay: "deposit_paid", cloths: 8, color: "black" },
  { n: 5, day: 16, name: "Riley Donovan", company: "Brightpath Studio", type: "workshop-class", guests: 35, from: "10:00", to: "16:00", pkg: "workshop", stage: "confirmed", pay: "deposit_paid", notes: "Session is streamed. Test the stream the day before." },
  { n: 6, day: 24, name: "Jamie Okafor", type: "wedding-reception", guests: 85, from: "16:00", to: "23:00", pkg: "led", stage: "pending", pay: "deposit_paid", cloths: 10, color: "white", setup: true },
  { n: 7, day: 31, name: "Drew Santiago", company: "Palm Coast Credit Union", type: "corporate-meeting", guests: 50, from: "08:00", to: "13:00", pkg: "basic", stage: "pending", pay: "pending" },
  { n: 8, day: -3, name: "Quinn Harper", type: "graduation-party", guests: 65, from: "15:00", to: "21:00", pkg: "basic", stage: "post_event", pay: "fully_paid", cloths: 6, color: "black" },
  { n: 9, day: -12, name: "Sam Ferreira", company: "Harbor Arts Collective", type: "workshop-class", guests: 30, from: "11:00", to: "15:00", pkg: "none", stage: "closed_review_complete", pay: "fully_paid" },
];

const PACKAGE_COST = { none: 0, basic: 79, led: 99, workshop: 149 } as const;

export function buildDemoTables(now: Date): DemoTables {
  const today = orlandoToday(now);
  const at = (days: number, time = "14:00") => `${shift(today, days)}T${time}:00+00:00`;

  const staff = [
    { id: DEMO_STAFF_ID, full_name: "Jordan Ellis", email: "appreview-staff@orlandoeventvenue.org", role: "Custodial", payroll_type: "per_assignment", hourly_rate: 0 },
    { id: id(1, 2), full_name: "Alex Moreno", email: "alex.moreno@example.com", role: "Production", payroll_type: "hourly", hourly_rate: 25 },
    { id: id(1, 3), full_name: "Robin Chase", email: "robin.chase@example.com", role: "Assistant", payroll_type: "hourly", hourly_rate: 18 },
  ].map((s, i) => ({ ...s, phone: `(407) 555-01${10 + i}`, is_active: true, user_id: null, created_at: at(-200), updated_at: at(-200) }));

  const bookings = SEEDS.map((s) => {
    const hours = Number(s.to.slice(0, 2)) - Number(s.from.slice(0, 2));
    const base = hours * 140;
    const pkgCost = PACKAGE_COST[s.pkg ?? "none"] * hours;
    const extras = (s.cloths ?? 0) * 5 + (s.setup ? 100 : 0);
    const total = base + 199 + pkgCost + extras;
    const deposit = Math.round(total / 2);
    const paid = s.pay === "fully_paid";
    const hasDeposit = s.pay !== "pending";
    return {
      id: id(2, s.n),
      reservation_number: `OEV-DEMO0${s.n}`,
      event_date: shift(today, s.day),
      start_time: `${s.from}:00`,
      end_time: `${s.to}:00`,
      booking_type: "hourly",
      booking_origin: s.origin ?? "website",
      source: "website",
      number_of_guests: s.guests,
      event_type: s.type,
      event_type_other: null,
      full_name: s.name,
      company: s.company ?? null,
      email: `${s.name.toLowerCase().replace(/\W+/g, ".")}@example.com`,
      phone: `(407) 555-01${30 + s.n}`,
      package: s.pkg ?? "none",
      package_start_time: s.pkg && s.pkg !== "none" ? `${s.from}:00` : null,
      package_end_time: s.pkg && s.pkg !== "none" ? `${s.to}:00` : null,
      setup_breakdown: !!s.setup,
      tablecloths: !!s.cloths,
      tablecloth_quantity: s.cloths ?? 0,
      tablecloth_color: s.color ?? null,
      base_rental: base,
      cleaning_fee: 199,
      package_cost: pkgCost,
      optional_services: extras,
      taxes_fees: 0,
      total_amount: total,
      deposit_amount: deposit,
      balance_amount: total - deposit,
      discount_amount: 0,
      discount_code: null,
      processing_fee_pct: 3.5,
      deposit_fee: 0,
      balance_fee: 0,
      payment_status: s.pay,
      deposit_paid_at: hasDeposit ? at(s.day - 40) : null,
      balance_paid_at: paid ? at(s.day - 14) : null,
      balance_payment_url: null,
      status: s.stage === "pending" ? "pending_review" : "confirmed",
      lifecycle_status: s.stage,
      pre_event_ready: s.stage === "pre_event_ready" ? "true" : "false",
      host_report_step: null,
      client_notes: s.notes ?? null,
      internal_notes: [],
      agree_to_rules: true,
      signer_name: s.name,
      initials: s.name.split(" ").map((w) => w[0]).join(""),
      signature: s.name,
      signature_date: shift(today, s.day - 40),
      policy_id: POLICY_ID,
      series_id: null,
      required_staff_roles: ["cleaning"],
      no_staff_needed: false,
      beer_wine_service: false,
      alcohol_served: false,
      bar_package: "none",
      bar_package_label: null,
      bar_guest_count: null,
      bar_rate_per_guest: 0,
      bar_subtotal: 0,
      bar_setup: false,
      bar_setup_cost: 0,
      bartender_cost: 0,
      bar_client_phone_released: false,
      bar_customer_contacted: false,
      bar_customer_contacted_at: null,
      bar_internal_notes: null,
      production_survey: null,
      created_at: at(s.day - 40),
      updated_at: at(-1),
    };
  });

  let a = 0;
  const assign = (booking: number, staffN: number, role: string, response: string, extra: DemoRow = {}): DemoRow => {
    const b = bookings[booking - 1];
    return {
      id: id(3, ++a),
      booking_id: b.id,
      staff_id: id(1, staffN),
      assignment_role: role,
      assignment_type: role === "Custodial" ? "cleaning" : role === "Production" ? "production" : "other",
      cleaning_type: role === "Custodial" ? "regular" : null,
      notes: null,
      status: SEEDS[booking - 1].day < 0 ? "completed" : "assigned",
      response_status: response,
      response_at: response === "pending" ? null : at(-2),
      response_due_at: null,
      scheduled_date: b.event_date,
      scheduled_start_time: null,
      scheduled_end_time: null,
      tasks: [],
      customer_contacted: false,
      customer_contact_due_at: null,
      customer_contacted_at: null,
      celebration_surcharge: 0,
      auto_rejected: false,
      created_at: at(-10),
      updated_at: at(-2),
      ...extra,
    };
  };
  const assignments = [
    assign(1, 1, "Custodial", "accepted"),
    assign(1, 2, "Production", "accepted"),
    assign(2, 1, "Custodial", "accepted"),
    assign(2, 2, "Production", "accepted"),
    assign(2, 3, "Assistant", "accepted"),
    assign(3, 1, "Custodial", "pending"),
    assign(4, 1, "Custodial", "accepted"),
    assign(5, 2, "Production", "accepted"),
    assign(5, 1, "Custodial", "accepted"),
    assign(8, 1, "Custodial", "accepted"),
    assign(9, 1, "Custodial", "accepted"),
    { ...assign(4, 1, "Custodial", "accepted"), booking_id: null, cleaning_type: "deep", scheduled_date: shift(today, 1), scheduled_start_time: "10:00:00", scheduled_end_time: "12:00:00", notes: "Deep clean before the weekend." },
  ];

  const locations = ["Supply Closet", "Prep Kitchen", "Bathrooms"].map((name, i) => ({
    id: id(6, i + 1), name, slug: name.toLowerCase().replace(/\s+/g, "-"), created_at: at(-200), updated_at: at(-200),
  }));
  const products = [["Trash bags", "box"], ["Paper towels", "roll"], ["Hand soap", "bottle"], ["Floor cleaner", "bottle"], ["Toilet paper", "roll"]].map(([name, unit], i) => ({
    id: id(7, i + 1), name, unit, default_min_level: 3, is_active: true, created_at: at(-200), updated_at: at(-200),
  }));
  const stock = [[1, 1, 6], [2, 2, 8], [3, 3, 2], [4, 1, 0], [5, 3, 12]].map(([product, location, level], i) => ({
    id: id(8, i + 1), product_id: id(7, product), location_id: id(6, location), current_level: level, min_level: 3,
    status: level === 0 ? "out" : level < 3 ? "low" : "stocked", photo_url: null, notes: null, shelf_label: null, updated_by_user_id: null, updated_at: at(-1 - i),
  }));

  const invoice = (n: number, over: DemoRow): DemoRow => ({
    id: id(4, n), invoice_number: `INV-DEMO${n}`, description: null, customer_email: "billing@example.com", payment_status: "pending",
    payment_url: null, paid_at: null, line_items: [], is_recurring: false, recurring_active: false, recurring_template_only: false, recurring_parent_id: null,
    processing_fee_pct: 3.5, processing_fee: 0, discount_amount: 0, payment_method_mode: "card", cc_emails: [], voided_at: null,
    email_sent_at: at(-4), created_at: at(-4), updated_at: at(-4), ...over,
  });

  return {
    bookings,
    staff_members: staff,
    booking_staff_assignments: assignments,
    booking_policies: [{
      id: POLICY_ID, policy_name: "WEBSITE_FULL_FLOW", description: "Full automation", requires_payment: true, send_deposit_emails: true,
      send_balance_emails: true, send_pre_event_30d: true, send_pre_event_7d: true, send_pre_event_1d: true, include_host_report: true,
      send_cleaning_report: true, send_customer_confirmation: true, requires_staff_assignment: false, send_staff_assignment_emails: true, auto_lifecycle_transitions: true,
    }],
    driver_license_uploads: SEEDS.filter((s) => s.n !== 5).map((s) => ({ path: `${DEMO_FILE_PREFIX}${s.n}`, side: "front", booking_id: id(2, s.n), created_at: at(s.day - 40) })),
    booking_addon_invoices: [{
      id: id(5, 1), booking_id: id(2, 4), package: "basic", package_start_time: "12:00", package_end_time: "17:00", package_cost: 395,
      setup_breakdown: false, tablecloths: false, tablecloth_quantity: 0, tablecloth_color: null, optional_services_cost: 0, total_amount: 395,
      payment_status: "paid", payment_url: null, paid_at: at(-3), bar_package: "none", bar_package_label: null, bar_guest_count: null,
      bar_rate_per_guest: 0, bar_subtotal: 0, bartender_cost: 0, bar_setup: false, bar_setup_cost: 0, processing_fee_pct: 3.5,
      processing_fee: 13.83, total_charged: 408.83, line_items: [], voided_at: null, created_at: at(-5),
    }],
    booking_events: [
      { id: id(10, 1), booking_id: id(2, 3), event_type: "deposit_paid", channel: "stripe", metadata: {}, created_at: at(-35) },
      { id: id(10, 2), booking_id: id(2, 2), event_type: "staff_assignment_accepted", channel: "staff_portal", metadata: { staff_name: "Jordan Ellis" }, created_at: at(-2) },
    ],
    booking_prep_checks: [{ id: id(11, 1), booking_id: id(2, 2), item: "tablecloths", done_at: at(-1), done_by: "Jordan Ellis" }],
    booking_cleaning_reports: [],
    standalone_cleaning_reports: [],
    invoices: [
      invoice(1, { title: "Extra hour", customer_name: "Casey Whitfield", amount: 140, subtotal: 140, total_charged: 144.9 }),
      invoice(2, { title: "Monthly rental", customer_name: "Harbor Arts Collective", amount: 600, subtotal: 600, total_charged: 621, payment_status: "paid", paid_at: at(-8), created_at: at(-10) }),
    ],
    discount_coupons: [
      { id: id(12, 1), code: "DEMO50", discount_type: "fixed_amount", discount_value: 50, applies_to: "base_rental", applies_to_hourly: true, applies_to_daily: true, is_active: true, expires_at: null, max_uses: null, created_at: at(-60), updated_at: at(-60) },
    ],
    inventory_locations: locations,
    inventory_products: products,
    inventory_stock: stock,
    // Read only through the payroll RPCs.
    demo_payroll: [[8, -3], [9, -12]].map(([n, day], i) => ({
      staff_name: "Jordan Ellis", staff_role: "Custodial", payroll_type: "per_assignment", assignment_date: shift(today, day), booking_id: id(2, n),
      assignment_id: id(3, n === 8 ? 10 : 11), reservation_number: `OEV-DEMO0${n}`, assignment_type: "cleaning", pay_category: "cleaning_base", pay_type: "regular",
      amount: 80, hours: null, rate: null, description: "Regular cleaning", assignment_status: "completed", paid_status: i === 0 ? "pending" : "paid",
      paid_at: i === 0 ? null : at(-5), payroll_item_id: id(13, i + 1), created_at: at(day), response_status: "accepted",
    })),
  };
}
