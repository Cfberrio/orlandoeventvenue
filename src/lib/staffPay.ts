// E-5 (86e40ach2): pay type and rate on the Staff form.
//
// Mirrors populate_staff_payroll_items:
// - hourly: hours x hourly_rate (the DB falls back to $50 when the rate is empty,
//   so the form requires an explicit rate instead of relying on that).
// - per_assignment: Bar Vendor gets hourly_rate as a flat fee per event;
//   Assistant gets $80; Custodial is paid by cleaning type ($40/$80/$150).
// - none: no payroll lines are ever generated.
//
// 2026-11-30 fixes:
// - staff_members.hourly_rate is NOT NULL (default 0). E-5 sent null for
//   "none" and "per event" (non-bar), so every save of those staff failed
//   with 23502 and the office could not enter pay for the "none" staff.
//   Unused rates are now stored as 0.
// - Assistant on "per event" may carry its own flat fee (empty = $80), the
//   same rule as populate_staff_payroll_items.

export type PayrollType = "none" | "hourly" | "per_assignment";

export const PAYROLL_TYPES: { value: PayrollType; label: string }[] = [
  { value: "hourly", label: "Hourly" },
  { value: "per_assignment", label: "Per event" },
  { value: "none", label: "Not paid through payroll" },
];

export const ASSISTANT_DEFAULT_FEE = 80;

/** Whether the rate field applies, and what it means, for this pay type + role. */
export function rateField(payrollType: PayrollType, role: string): { label: string; optional?: boolean } | null {
  if (payrollType === "hourly") return { label: "Hourly rate ($ per hour) *" };
  if (payrollType === "per_assignment" && role === "Bar Vendor") return { label: "Flat fee per event ($) *" };
  if (payrollType === "per_assignment" && role === "Assistant") {
    return { label: `Flat fee per event ($, empty = $${ASSISTANT_DEFAULT_FEE})`, optional: true };
  }
  return null;
}

/** Plain-language explanation of what payroll will generate. */
export function payExplanation(payrollType: PayrollType, role: string, rate: number | null): string {
  if (payrollType === "none") return "No payroll lines are created for this person.";
  if (payrollType === "hourly") {
    return rate && rate > 0
      ? `Paid $${rate.toFixed(2)} per hour worked on each event.`
      : "Enter the hourly rate.";
  }
  if (role === "Bar Vendor") {
    return rate && rate > 0 ? `Paid a flat $${rate.toFixed(2)} per event.` : "Enter the flat fee per event.";
  }
  if (role === "Assistant") {
    return `Paid a flat $${(rate && rate > 0 ? rate : ASSISTANT_DEFAULT_FEE).toFixed(2)} per event.`;
  }
  if (role === "Custodial") return "Paid by cleaning type: touch-up $40, regular $80, deep $150 (+ celebration surcharge).";
  return "This role has no per-event rate: payroll will create no lines. Use Hourly instead.";
}

export interface StaffPayInput {
  payrollType: PayrollType;
  role: string;
  rate: string;
}

/** Returns an error message, or null when the pay settings are valid. */
export const PER_EVENT_ROLES = ["Bar Vendor", "Assistant", "Custodial"];

export function validateStaffPay(input: StaffPayInput): string | null {
  // Payroll has per-event rules only for these roles; any other role on
  // "per event" would be completed with no pay line (Codex review, Phase 2A).
  if (input.payrollType === "per_assignment" && !PER_EVENT_ROLES.includes(input.role)) {
    return `${input.role || "This role"} has no per-event rate; choose Hourly`;
  }
  const field = rateField(input.payrollType, input.role);
  if (!field) return null;
  if (field.optional && input.rate.trim() === "") return null;
  const n = Number(input.rate);
  if (input.rate.trim() === "" || !Number.isFinite(n) || n <= 0) {
    return input.payrollType === "hourly" ? "Enter an hourly rate above $0" : "Enter a flat fee above $0";
  }
  if (n > 1000) return "Rate looks too high; check the amount";
  return null;
}

/**
 * Values to store: the rate is kept only where payroll reads it. The column is
 * NOT NULL, so an unused rate is 0 (never null).
 */
export function staffPayValues(input: StaffPayInput): { payroll_type: PayrollType; hourly_rate: number } {
  const field = rateField(input.payrollType, input.role);
  const n = Number(input.rate);
  return {
    payroll_type: input.payrollType,
    hourly_rate: field && input.rate.trim() !== "" && Number.isFinite(n) ? Math.round(n * 100) / 100 : 0,
  };
}

/** Role options for the form; a legacy role on an existing record stays selectable. */
export function staffRoleOptions(base: readonly string[], current: string | null | undefined): string[] {
  return current && !base.includes(current) ? [...base, current] : [...base];
}

/**
 * One line for the Staff table: how this person is paid (Luis, 2026-12-07:
 * "a list of people with their role and their pay: rate, hourly or flat").
 * Mirrors populate_staff_payroll_items, same as payExplanation.
 */
export function staffPaySummary(payrollType: string | null | undefined, role: string, rate: number | string | null | undefined): string {
  const n = Number(rate ?? 0);
  if (payrollType === "hourly") return n > 0 ? `Hourly · $${n.toFixed(2)}/h` : "Hourly · no rate set";
  if (payrollType === "per_assignment") {
    if (role === "Bar Vendor") return n > 0 ? `Flat · $${n.toFixed(2)} per event` : "Flat · no fee set";
    if (role === "Assistant") return `Flat · $${(n > 0 ? n : ASSISTANT_DEFAULT_FEE).toFixed(2)} per event`;
    if (role === "Custodial") return "Flat · by cleaning type ($40/$80/$150)";
    return "Per event · no rule for this role";
  }
  return "Not paid through payroll";
}

/** True when the pay line would come out at $0 or missing: the table flags it. */
export function staffPayNeedsAttention(payrollType: string | null | undefined, role: string, rate: number | string | null | undefined): boolean {
  const n = Number(rate ?? 0);
  if (payrollType === "hourly") return !(n > 0);
  if (payrollType === "per_assignment") return role === "Bar Vendor" ? !(n > 0) : !PER_EVENT_ROLES.includes(role);
  return true;
}
