import { describe, expect, it } from "vitest";
import { achFee, isAchOn, modeForAchToggle, normalizeMode } from "./invoicePaymentMethod";

// "Turn on ACH" switch (ClickUp 1dfqjx6y59h, Luis 2026-12-07).
describe("ACH switch", () => {
  it("off = card only, on = payer's choice", () => {
    expect(modeForAchToggle(false)).toBe("card");
    expect(modeForAchToggle(true)).toBe("choice");
  });

  it("reads choice and legacy ACH-only rows as on, everything else as off", () => {
    expect(isAchOn("choice")).toBe(true);
    expect(isAchOn("ach")).toBe(true);
    expect(isAchOn("card")).toBe(false);
    expect(isAchOn(null)).toBe(false);
    expect(isAchOn("bogus")).toBe(false);
  });

  it("round-trips through the switch", () => {
    for (const on of [true, false]) expect(isAchOn(modeForAchToggle(on))).toBe(on);
    expect(normalizeMode(modeForAchToggle(true))).toBe("choice");
  });

  it("ACH fee is 1% with no cap", () => {
    expect(achFee(5)).toBe(0.05);
    expect(achFee(100)).toBe(1);
    expect(achFee(1000)).toBe(10);
  });
});
