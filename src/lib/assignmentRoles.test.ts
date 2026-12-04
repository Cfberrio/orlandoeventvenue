import { describe, expect, it } from "vitest";
import {
  ASSIGNMENT_ROLE_OPTIONS,
  STAFF_ROLE_OPTIONS,
  assignmentRoleLabel,
  assignmentTypeFor,
  defaultAssignmentRoleFor,
  evaluateStaffing,
  roleKeyOf,
} from "./staffingRoles";
import { staffRoleLabel } from "../../supabase/functions/_shared/staff-roles";

// ClickUp 1dfqjx6y5nt (2026-12-04): the "Add New Assignment" dropdown offered
// Production · Custodial · Assistant while the booking required Production ·
// Cleaning · Assistant · Bartender, so a required Bartender could never be filled.

describe("assignment dropdown cannot drift from the required roles", () => {
  it("offers exactly the required-role list, same order, same labels", () => {
    expect(ASSIGNMENT_ROLE_OPTIONS.map((o) => o.key)).toEqual(STAFF_ROLE_OPTIONS.map((o) => o.key));
    expect(ASSIGNMENT_ROLE_OPTIONS.map((o) => o.label)).toEqual(["Production", "Cleaning", "Assistant", "Bartender"]);
    expect(ASSIGNMENT_ROLE_OPTIONS.map((o) => o.label)).toEqual(STAFF_ROLE_OPTIONS.map((o) => o.label));
  });

  it("every stored value fills the role it is labelled as (same rule as public._staff_role_key)", () => {
    for (const o of ASSIGNMENT_ROLE_OPTIONS) {
      expect(roleKeyOf(o.value, assignmentTypeFor(o.value))).toBe(o.key);
    }
  });

  it("keeps the stored values payroll and the staff portal key on", () => {
    expect(Object.fromEntries(ASSIGNMENT_ROLE_OPTIONS.map((o) => [o.key, o.value]))).toEqual({
      production: "Production",
      cleaning: "Custodial",
      assistant: "Assistant",
      bartender: "Bar Vendor",
    });
  });

  it("a Staff-tab bartender is never a bar_service row (that belongs to the Bar Service card)", () => {
    expect(assignmentTypeFor("Bar Vendor")).toBe("other");
    expect(assignmentTypeFor("Custodial")).toBe("cleaning");
    expect(assignmentTypeFor("Production")).toBe("other");
    expect(assignmentTypeFor("Assistant")).toBe("other");
  });

  it("OEV-HAW76H: a bartender added from the Staff tab clears 'Bartender' once accepted", () => {
    const base = { noStaffNeeded: false, requiredRoles: ["cleaning", "bartender"] };
    const cleaner = { assignment_role: "Custodial", assignment_type: "cleaning", status: "assigned", response_status: "accepted" };
    const bar = { assignment_role: "Bar Vendor", assignment_type: assignmentTypeFor("Bar Vendor"), status: "assigned" };
    expect(evaluateStaffing({ ...base, assignments: [cleaner] }).summary).toBe("Still needed: Bartender");
    expect(evaluateStaffing({ ...base, assignments: [cleaner, { ...bar, response_status: "pending" }] }).roles[1].state).toBe("pending");
    expect(evaluateStaffing({ ...base, assignments: [cleaner, { ...bar, response_status: "accepted" }] }).staffMet).toBe(true);
  });
});

describe("dropdown default follows the person's staff type", () => {
  it.each([
    ["Bar Vendor", "Bar Vendor"],
    ["Custodial", "Custodial"],
    ["cleaner", "Custodial"],
    ["Production", "Production"],
    ["Assistant", "Assistant"],
    ["Something else", ""],
    [undefined, ""],
  ])("%s -> %s", (staffRole, value) => {
    expect(defaultAssignmentRoleFor(staffRole)).toBe(value);
  });
});

describe("labels", () => {
  it.each([
    ["Custodial", "cleaning", "Cleaning"],
    ["Custodial", "other", "Cleaning"],
    ["cleaner", "cleaning", "Cleaning"],
    ["Bar Vendor", "bar_service", "Bartender"],
    ["Bar Vendor", "other", "Bartender"],
    ["Production", "other", "Production"],
    ["Assistant", "other", "Assistant"],
  ])("%s/%s reads %s, in the app and in staff emails", (role, type, label) => {
    expect(assignmentRoleLabel(role, type)).toBe(label);
    expect(staffRoleLabel(role, type)).toBe(label);
  });

  it("an empty role reads Staff", () => {
    expect(assignmentRoleLabel(null, null)).toBe("Staff");
    expect(staffRoleLabel(null, null)).toBe("Staff");
  });
});
