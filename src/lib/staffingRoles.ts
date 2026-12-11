// Staffing per booking (Luis, 2026-11-30). The database owns the rule
// (evaluate_booking_readiness, migration 20261201112000); this file mirrors it
// so the Staff tab can say what is still missing before the server answers.
//
// - no_staff_needed: staff is not required for Pre-Event Ready.
// - required roles: one ACCEPTED assignment per role. Extra people, or people
//   in roles that are not required, never block.
// - neither (every booking before this change): legacy rule, at least one
//   staff member and every assigned person accepted.
// No role is required unless the admin picks it, so a cleaner is never
// required on an external booking by default.

export type StaffRoleKey = "production" | "cleaning" | "assistant" | "bartender";

export const STAFF_ROLE_OPTIONS: { key: StaffRoleKey; label: string; hint: string }[] = [
  { key: "production", label: "Production", hint: "Producer for the event" },
  { key: "cleaning", label: "Cleaning", hint: "Custodial / cleaner" },
  { key: "assistant", label: "Assistant", hint: "Setup and support" },
  { key: "bartender", label: "Bartender", hint: "Bar vendor or bartender" },
];

const ROLE_ORDER: StaffRoleKey[] = STAFF_ROLE_OPTIONS.map((o) => o.key);

/** Same mapping as public._staff_role_key. */
export function roleKeyOf(assignmentRole: string | null | undefined, assignmentType: string | null | undefined): string {
  const role = assignmentRole ?? "";
  const type = assignmentType ?? "";
  if (type === "bar_service" || role === "Bar Vendor" || role === "Bartender") return "bartender";
  if (role === "Custodial" || role === "cleaner" || type === "cleaning") return "cleaning";
  if (role === "Production" || type === "production") return "production";
  if (role === "Assistant") return "assistant";
  return role.toLowerCase();
}

export function roleLabel(key: string): string {
  return STAFF_ROLE_OPTIONS.find((o) => o.key === key)?.label ?? key.charAt(0).toUpperCase() + key.slice(1);
}

// ---------------------------------------------------------------------------
// Assignment roles (ClickUp 1dfqjx6y5nt, 2026-12-04). The "Add New Assignment"
// dropdown used to list Production · Custodial · Assistant: no Bartender, and
// "Custodial" where the requirement says "Cleaning". It is now built from
// STAFF_ROLE_OPTIONS so the two lists cannot drift.
//
// The office sees the label. The database keeps the value it always stored,
// because payroll (populate_staff_payroll_items), the staff portal, the cleaning
// reminders and GHL all key on it: cleaning stays "Custodial" (with
// assignment_type 'cleaning' and a cleaning type), bartender stays "Bar Vendor".
// A bartender added from the Staff tab gets assignment_type 'other', never
// 'bar_service': that type belongs to the Bar Service card
// (admin_assign_bar_vendor), which also keeps bookings.bar_vendor_id in step.
// ---------------------------------------------------------------------------
export const ASSIGNMENT_ROLE_VALUE: Record<StaffRoleKey, string> = {
  production: "Production",
  cleaning: "Custodial",
  assistant: "Assistant",
  bartender: "Bar Vendor",
};

export const ASSIGNMENT_ROLE_OPTIONS: { key: StaffRoleKey; value: string; label: string }[] = STAFF_ROLE_OPTIONS.map(
  (o) => ({ key: o.key, value: ASSIGNMENT_ROLE_VALUE[o.key], label: o.label }),
);

/** What the office and staff read for a stored assignment role ("Custodial" -> "Cleaning"). */
export function assignmentRoleLabel(assignmentRole: string | null | undefined, assignmentType?: string | null): string {
  if (!assignmentRole && !assignmentType) return "Staff";
  return roleLabel(roleKeyOf(assignmentRole, assignmentType));
}

/** Dropdown default for a staff member's type (a Bar Vendor gets Bartender). "" when there is no match. */
export function defaultAssignmentRoleFor(staffRole: string | null | undefined): string {
  const key = roleKeyOf(staffRole, null);
  return key in ASSIGNMENT_ROLE_VALUE ? ASSIGNMENT_ROLE_VALUE[key as StaffRoleKey] : "";
}

/** The assignment_type a Staff-tab assignment is inserted with, from the role value picked. */
export function assignmentTypeFor(assignmentRole: string): "cleaning" | "other" {
  return roleKeyOf(assignmentRole, null) === "cleaning" ? "cleaning" : "other";
}

/** Canonical order, no duplicates, unknown keys dropped (the RPC refuses them). */
export function normalizeRoles(roles: readonly string[]): StaffRoleKey[] {
  const set = new Set(roles);
  return ROLE_ORDER.filter((k) => set.has(k));
}

export interface StaffingAssignment {
  assignment_role: string;
  assignment_type: string | null;
  status: string | null;
  response_status: string | null;
}

export type StaffingMode = "none" | "roles" | "legacy";

export interface RoleStatus {
  key: StaffRoleKey;
  label: string;
  state: "accepted" | "pending" | "declined" | "missing";
}

export interface StaffingView {
  mode: StaffingMode;
  /** Whether the staff part of the readiness rule is met. */
  staffMet: boolean;
  roles: RoleStatus[];
  summary: string;
}

/**
 * 2026-12 bar policy (1dfqjx6yzpd): when alcohol is served an OEV bartender
 * is required. Mirrors trg_bookings_alcohol_requires_bartender, which stores
 * the same thing on the booking (no_staff_needed off, "bartender" added).
 */
export function effectiveStaffing(input: {
  noStaffNeeded: boolean;
  requiredRoles: readonly string[];
  alcoholServed?: boolean | null;
}): { noStaffNeeded: boolean; requiredRoles: StaffRoleKey[] } {
  const roles = normalizeRoles(input.requiredRoles);
  if (!input.alcoholServed) return { noStaffNeeded: input.noStaffNeeded, requiredRoles: input.noStaffNeeded ? [] : roles };
  const base = input.noStaffNeeded ? [] : roles;
  return { noStaffNeeded: false, requiredRoles: normalizeRoles([...base, "bartender"]) };
}

export function evaluateStaffing(input: {
  noStaffNeeded: boolean;
  requiredRoles: readonly string[];
  assignments: readonly StaffingAssignment[];
  alcoholServed?: boolean | null;
}): StaffingView {
  const active = input.assignments.filter((a) => a.status !== "cancelled");
  const eff = effectiveStaffing(input);
  const roles = eff.requiredRoles;

  if (eff.noStaffNeeded) {
    return { mode: "none", staffMet: true, roles: [], summary: "No staff needed for this event" };
  }

  if (roles.length === 0) {
    // Legacy: bar vendors are outside the rule, everyone else must accept.
    const counted = active.filter((a) => (a.assignment_type ?? "") !== "bar_service");
    const accepted = counted.filter((a) => a.response_status === "accepted").length;
    const met = counted.length > 0 && accepted === counted.length;
    return {
      mode: "legacy",
      staffMet: met,
      roles: [],
      summary:
        counted.length === 0
          ? "No staff assigned yet (every assigned person must accept)"
          : `Staff accepted: ${accepted}/${counted.length} (every assigned person must accept)`,
    };
  }

  const statuses: RoleStatus[] = roles.map((key) => {
    const inRole = active.filter((a) => roleKeyOf(a.assignment_role, a.assignment_type) === key);
    const resp = (a: StaffingAssignment) => a.response_status ?? "pending";
    const state: RoleStatus["state"] = inRole.some((a) => resp(a) === "accepted")
      ? "accepted"
      : inRole.some((a) => resp(a) === "pending")
        ? "pending"
        : inRole.some((a) => resp(a) === "rejected")
          ? "declined"
          : "missing";
    return { key, label: roleLabel(key), state };
  });
  const met = statuses.every((s) => s.state === "accepted");
  const open = statuses.filter((s) => s.state !== "accepted").map((s) => s.label);
  return {
    mode: "roles",
    staffMet: met,
    roles: statuses,
    summary: met ? "Every required role has an accepted person" : `Still needed: ${open.join(", ")}`,
  };
}

// ---------------------------------------------------------------------------
// Assignment pay. Each person's pay type and rate live on the Staff page
// (staff_members.payroll_type + hourly_rate) and the admin edits them there
// (Luis, 2026-12-07, ClickUp 1dfqjx6y5nt). Payroll reads that rate when the
// pay line is built (job completed or hours saved). The office can still set
// another rate on one job; that wins until the pay line is paid. Until
// 2026-12-07 the DB stamped a fixed $50/h on every Production job, which hid
// rate changes made on the Staff page (removed in 20261207150000).
// ---------------------------------------------------------------------------
export const MAX_HOURLY_RATE = 1000;
export const MAX_PAY_LABEL = 80;

export function validateHourlyRate(rate: string, label = ""): string | null {
  const n = Number(rate);
  if (rate.trim() === "" || !Number.isFinite(n) || n <= 0) return "Enter an hourly rate above $0";
  if (n > MAX_HOURLY_RATE) return `Hourly rate must be $${MAX_HOURLY_RATE} or less`;
  if (label.trim().length > MAX_PAY_LABEL) return `Label must be ${MAX_PAY_LABEL} characters or less`;
  return null;
}

export interface AssignmentPayRow {
  assignment_role: string;
  assignment_type: string | null;
  cleaning_type: string | null;
  pay_override_mode: string | null;
  pay_override_amount: number | null;
  pay_hourly_rate: number | null;
  pay_label: string | null;
  staff_payroll_type: string | null;
  staff_hourly_rate: number | null;
}

/** One line telling the office what this assignment will pay. */
export function describeAssignmentPay(a: AssignmentPayRow): string {
  const label = a.pay_label?.trim() ? ` (${a.pay_label.trim()})` : "";
  if (a.pay_override_mode === "hourly" && a.pay_hourly_rate != null) {
    return `$${Number(a.pay_hourly_rate).toFixed(2)}/h${label}`;
  }
  if (a.pay_override_mode === "override" && a.pay_override_amount != null) {
    return `$${Number(a.pay_override_amount).toFixed(2)} agreed${label}`;
  }
  if (a.pay_override_mode === "excluded") return "No pay (void)";
  if (a.staff_payroll_type === "none") return "Not paid through payroll: set a rate";
  if (a.staff_payroll_type === "hourly") {
    // A 0 rate pays $0 in payroll, so never show a made-up default here.
    return Number(a.staff_hourly_rate) > 0
      ? `$${Number(a.staff_hourly_rate).toFixed(2)}/h (staff rate)`
      : "Hourly with no rate: set it on the Staff page";
  }
  if (a.assignment_role === "Bar Vendor" || a.assignment_type === "bar_service") {
    return a.staff_hourly_rate ? `$${Number(a.staff_hourly_rate).toFixed(2)} per event` : "Per event";
  }
  if (a.assignment_role === "Assistant") {
    return `$${Number(a.staff_hourly_rate && a.staff_hourly_rate > 0 ? a.staff_hourly_rate : 80).toFixed(2)} per event`;
  }
  if (a.cleaning_type) {
    const base: Record<string, number> = { touch_up: 40, regular: 80, deep: 150 };
    return `$${(base[a.cleaning_type] ?? 0).toFixed(2)} cleaning`;
  }
  return "Per event";
}
