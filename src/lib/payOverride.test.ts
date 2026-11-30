import { describe, expect, it } from "vitest";
import { payModeOf, payRpcArgs, validatePayOverride } from "./payOverride";

describe("pay override (E-6)", () => {
  it("requires a reason for override and void, and a valid amount for override", () => {
    expect(validatePayOverride({ mode: "computed", amount: "", reason: "" })).toBeNull();
    expect(validatePayOverride({ mode: "excluded", amount: "", reason: " " })).toMatch(/why/);
    expect(validatePayOverride({ mode: "override", amount: "", reason: "flat" })).toMatch(/amount/);
    expect(validatePayOverride({ mode: "override", amount: "20000", reason: "flat" })).toMatch(/10,000/);
    expect(validatePayOverride({ mode: "override", amount: "0", reason: "volunteer" })).toBeNull();
  });

  it("reads the stored mode", () => {
    expect(payModeOf({ pay_override_mode: "excluded" })).toBe("excluded");
    expect(payModeOf({ pay_override_mode: null })).toBe("computed");
    expect(payModeOf(null)).toBe("computed");
    expect(payModeOf({ pay_override_mode: "hourly" })).toBe("hourly");
  });

  it("hourly mode needs a rate, not a reason", () => {
    expect(validatePayOverride({ mode: "hourly", amount: "", reason: "", rate: "" })).toMatch(/hourly rate/);
    expect(validatePayOverride({ mode: "hourly", amount: "", reason: "", rate: "50" })).toBeNull();
  });

  it("builds admin_set_assignment_pay arguments", () => {
    expect(payRpcArgs("a1", { mode: "hourly", amount: "", reason: " ", rate: "55", label: " Setup " })).toEqual({
      p_assignment_id: "a1",
      p_mode: "hourly",
      p_amount: null,
      p_reason: null,
      p_rate: 55,
      p_label: "Setup",
    });
    expect(payRpcArgs("a1", { mode: "computed", amount: "9", reason: "x", rate: "55", label: "L" })).toEqual({
      p_assignment_id: "a1",
      p_mode: "computed",
      p_amount: null,
      p_reason: null,
      p_rate: null,
      p_label: null,
    });
  });
});
