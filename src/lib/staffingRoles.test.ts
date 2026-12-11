import { describe, expect, it } from "vitest";
import {
  describeAssignmentPay,
  effectiveStaffing,
  evaluateStaffing,
  normalizeRoles,
  roleKeyOf,
  validateHourlyRate,
  type StaffingAssignment,
} from "./staffingRoles";

const a = (role: string, response: string | null, extra: Partial<StaffingAssignment> = {}): StaffingAssignment => ({
  assignment_role: role,
  assignment_type: role === "Custodial" ? "cleaning" : "other",
  status: "assigned",
  response_status: response,
  ...extra,
});

describe("staffing gate (mirrors evaluate_booking_readiness)", () => {
  it("no staff needed: met with nobody assigned", () => {
    const v = evaluateStaffing({ noStaffNeeded: true, requiredRoles: ["production"], assignments: [] });
    expect(v.mode).toBe("none");
    expect(v.staffMet).toBe(true);
  });

  it("legacy (nothing picked): needs >= 1 person and everyone accepted", () => {
    expect(evaluateStaffing({ noStaffNeeded: false, requiredRoles: [], assignments: [] }).staffMet).toBe(false);
    expect(
      evaluateStaffing({ noStaffNeeded: false, requiredRoles: [], assignments: [a("Custodial", "accepted"), a("Assistant", "pending")] })
        .staffMet,
    ).toBe(false);
    expect(
      evaluateStaffing({ noStaffNeeded: false, requiredRoles: [], assignments: [a("Custodial", "accepted"), a("Assistant", "rejected")] })
        .staffMet,
    ).toBe(false);
    const ok = evaluateStaffing({ noStaffNeeded: false, requiredRoles: [], assignments: [a("Custodial", "accepted")] });
    expect(ok.mode).toBe("legacy");
    expect(ok.staffMet).toBe(true);
  });

  it("legacy ignores bar vendors and cancelled assignments", () => {
    const v = evaluateStaffing({
      noStaffNeeded: false,
      requiredRoles: [],
      assignments: [
        a("Custodial", "accepted"),
        a("Bar Vendor", "pending", { assignment_type: "bar_service" }),
        a("Production", "pending", { status: "cancelled" }),
      ],
    });
    expect(v.staffMet).toBe(true);
  });

  it("roles: one accepted person per required role; extras never block", () => {
    const v = evaluateStaffing({
      noStaffNeeded: false,
      requiredRoles: ["production"],
      assignments: [a("Production", "accepted"), a("Assistant", "pending"), a("Custodial", "rejected")],
    });
    expect(v.mode).toBe("roles");
    expect(v.staffMet).toBe(true);
  });

  it("roles: reports each open role's state", () => {
    const v = evaluateStaffing({
      noStaffNeeded: false,
      requiredRoles: ["cleaning", "production", "bartender", "assistant"],
      assignments: [a("Production", "pending"), a("Custodial", "rejected"), a("Assistant", "accepted")],
    });
    expect(v.staffMet).toBe(false);
    expect(v.roles.map((r) => `${r.key}:${r.state}`)).toEqual([
      "production:pending",
      "cleaning:declined",
      "assistant:accepted",
      "bartender:missing",
    ]);
    expect(v.summary).toBe("Still needed: Production, Cleaning, Bartender");
  });

  it("external booking with only production required needs no cleaner", () => {
    const v = evaluateStaffing({ noStaffNeeded: false, requiredRoles: ["production"], assignments: [a("Production", "accepted")] });
    expect(v.staffMet).toBe(true);
  });

  it("maps assignment roles like public._staff_role_key", () => {
    expect(roleKeyOf("Custodial", "other")).toBe("cleaning");
    expect(roleKeyOf("cleaner", "cleaning")).toBe("cleaning");
    expect(roleKeyOf("Bar Vendor", "bar_service")).toBe("bartender");
    expect(roleKeyOf("Production", "other")).toBe("production");
    expect(roleKeyOf("Assistant", "other")).toBe("assistant");
  });

  it("normalizes roles to canonical order without duplicates or unknowns", () => {
    expect(normalizeRoles(["cleaning", "production", "production", "dj"])).toEqual(["production", "cleaning"]);
  });
});

describe("assignment pay", () => {
  it("with no rate on the job, shows the person's Staff-page rate, never a made-up $50", () => {
    const row = {
      assignment_role: "Production", assignment_type: "other", cleaning_type: null,
      pay_override_mode: null, pay_override_amount: null, pay_hourly_rate: null, pay_label: null,
      staff_payroll_type: "hourly", staff_hourly_rate: 40,
    };
    expect(describeAssignmentPay(row)).toBe("$40.00/h (staff rate)");
    expect(describeAssignmentPay({ ...row, staff_hourly_rate: 0 })).toMatch(/no rate: set it on the Staff page/);
    expect(describeAssignmentPay({ ...row, assignment_role: "Bar Vendor", staff_hourly_rate: 50 })).toBe("$50.00/h (staff rate)");
  });

  it("validates the hourly rate and label", () => {
    expect(validateHourlyRate("")).toMatch(/above \$0/);
    expect(validateHourlyRate("0")).toMatch(/above \$0/);
    expect(validateHourlyRate("1001")).toMatch(/1000 or less/);
    expect(validateHourlyRate("50", "x".repeat(81))).toMatch(/80 characters/);
    expect(validateHourlyRate("62.5", "Lead producer")).toBeNull();
  });

  it("describes what each assignment will pay", () => {
    const base = {
      assignment_role: "Production",
      assignment_type: "other",
      cleaning_type: null,
      pay_override_mode: null,
      pay_override_amount: null,
      pay_hourly_rate: null,
      pay_label: null,
      staff_payroll_type: "hourly",
      staff_hourly_rate: 50,
    };
    expect(describeAssignmentPay({ ...base, pay_override_mode: "hourly", pay_hourly_rate: 50 })).toBe("$50.00/h");
    expect(describeAssignmentPay({ ...base, pay_override_mode: "hourly", pay_hourly_rate: 65, pay_label: "Lead" })).toBe(
      "$65.00/h (Lead)",
    );
    expect(describeAssignmentPay({ ...base, pay_override_mode: "excluded" })).toBe("No pay (void)");
    expect(describeAssignmentPay({ ...base, staff_payroll_type: "none" })).toMatch(/set a rate/);
    expect(
      describeAssignmentPay({ ...base, assignment_role: "Custodial", staff_payroll_type: "per_assignment", cleaning_type: "deep" }),
    ).toBe("$150.00 cleaning");
    expect(
      describeAssignmentPay({ ...base, assignment_role: "Assistant", staff_payroll_type: "per_assignment", staff_hourly_rate: 0 }),
    ).toBe("$80.00 per event");
  });
});

describe("alcohol served requires an OEV bartender (1dfqjx6yzpd)", () => {
  it("adds the bartender role to the picked roles", () => {
    expect(effectiveStaffing({ noStaffNeeded: false, requiredRoles: ["production"], alcoholServed: true })).toEqual({
      noStaffNeeded: false,
      requiredRoles: ["production", "bartender"],
    });
  });

  it("'no staff needed' does not exempt a bar: the bartender is still required", () => {
    expect(effectiveStaffing({ noStaffNeeded: true, requiredRoles: [], alcoholServed: true })).toEqual({
      noStaffNeeded: false,
      requiredRoles: ["bartender"],
    });
  });

  it("no alcohol: unchanged", () => {
    expect(effectiveStaffing({ noStaffNeeded: true, requiredRoles: [], alcoholServed: false })).toEqual({
      noStaffNeeded: true,
      requiredRoles: [],
    });
  });

  it("is not met until a bartender accepts", () => {
    const missing = evaluateStaffing({
      noStaffNeeded: false,
      requiredRoles: ["production"],
      alcoholServed: true,
      assignments: [a("Production", "accepted")],
    });
    expect(missing.staffMet).toBe(false);
    expect(missing.summary).toBe("Still needed: Bartender");

    const met = evaluateStaffing({
      noStaffNeeded: false,
      requiredRoles: ["production"],
      alcoholServed: true,
      assignments: [a("Production", "accepted"), a("Bar Vendor", "accepted")],
    });
    expect(met.staffMet).toBe(true);
  });
});
