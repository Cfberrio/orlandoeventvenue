import { describe, expect, it } from "vitest";
import { payExplanation, rateField, staffPayValues, staffRoleOptions, validateStaffPay } from "./staffPay";

describe("staff pay (E-5)", () => {
  it("asks for a rate only where payroll reads it", () => {
    expect(rateField("hourly", "Production")).not.toBeNull();
    expect(rateField("per_assignment", "Bar Vendor")).not.toBeNull();
    expect(rateField("per_assignment", "Assistant")?.optional).toBe(true);
    expect(rateField("per_assignment", "Custodial")).toBeNull();
    expect(rateField("none", "Production")).toBeNull();
  });

  it("requires a positive rate for hourly and bar vendor flat fee", () => {
    expect(validateStaffPay({ payrollType: "hourly", role: "Production", rate: "" })).toMatch(/hourly rate/);
    expect(validateStaffPay({ payrollType: "hourly", role: "Production", rate: "0" })).toMatch(/hourly rate/);
    expect(validateStaffPay({ payrollType: "per_assignment", role: "Bar Vendor", rate: "abc" })).toMatch(/flat fee/);
    expect(validateStaffPay({ payrollType: "hourly", role: "Production", rate: "5000" })).toMatch(/too high/);
    expect(validateStaffPay({ payrollType: "hourly", role: "Production", rate: "50" })).toBeNull();
    expect(validateStaffPay({ payrollType: "per_assignment", role: "Custodial", rate: "" })).toBeNull();
  });

  it("stores the rate only when it is used, and never null (column is NOT NULL)", () => {
    expect(staffPayValues({ payrollType: "hourly", role: "Production", rate: "52.499" })).toEqual({
      payroll_type: "hourly",
      hourly_rate: 52.5,
    });
    // The 4 "none" staff could not be saved: E-5 sent hourly_rate null (23502).
    expect(staffPayValues({ payrollType: "none", role: "Assistant", rate: "" })).toEqual({
      payroll_type: "none",
      hourly_rate: 0,
    });
    expect(staffPayValues({ payrollType: "per_assignment", role: "Custodial", rate: "99" })).toEqual({
      payroll_type: "per_assignment",
      hourly_rate: 0,
    });
    expect(staffPayValues({ payrollType: "per_assignment", role: "Assistant", rate: "" }).hourly_rate).toBe(0);
    expect(staffPayValues({ payrollType: "per_assignment", role: "Assistant", rate: "95" }).hourly_rate).toBe(95);
  });

  it("keeps a legacy role selectable on the record that has it", () => {
    const base = ["Custodial", "Production", "Assistant", "Bar Vendor"];
    expect(staffRoleOptions(base, "cleaner")).toEqual([...base, "cleaner"]);
    expect(staffRoleOptions(base, "Production")).toEqual(base);
  });

  it("explains what payroll will generate", () => {
    expect(payExplanation("none", "Production", null)).toMatch(/No payroll/);
    expect(payExplanation("per_assignment", "Assistant", null)).toMatch(/\$80/);
    expect(payExplanation("per_assignment", "Assistant", 95)).toMatch(/\$95.00/);
    expect(payExplanation("per_assignment", "Production", null)).toMatch(/no lines/);
    expect(payExplanation("hourly", "Production", 50)).toMatch(/\$50.00 per hour/);
  });

  it("rejects per-event pay for roles payroll has no per-event rule for", () => {
    expect(validateStaffPay({ payrollType: "per_assignment", role: "Production", rate: "" })).toMatch(/choose Hourly/);
    expect(validateStaffPay({ payrollType: "per_assignment", role: "Assistant", rate: "" })).toBeNull();
    expect(validateStaffPay({ payrollType: "per_assignment", role: "Assistant", rate: "-5" })).toMatch(/flat fee/);
  });
});
