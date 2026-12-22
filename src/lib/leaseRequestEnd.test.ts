import { describe, expect, it } from "vitest";
import { T, endTimeOptions, reasonText, timeLabel } from "@/lib/leaseRequest";

// Luis 2026-12-22 (ClickUp 1dfqjx70y4d): every D&R booking ends at 11:59 PM.
describe("socials end by 11:59 PM", () => {
  it("offers only same-day end times, up to 11:59 PM", () => {
    const o = endTimeOptions("social", "19:00", "23:00");
    expect(o[0]).toBe("19:30");
    expect(o[o.length - 1]).toBe("23:59");
    expect(o).not.toContain("00:00");
    expect(o).not.toContain("02:00");
  });
  it("keeps the current value visible when the start moves past it", () => {
    expect(endTimeOptions("social", "23:00", "21:00")).toContain("21:00");
  });
  it("other requests keep every half hour and gain 11:59 PM", () => {
    const o = endTimeOptions("extra", "19:00");
    expect(o).toContain("02:00");
    expect(o).toContain("23:59");
  });
  it("says 11:59 PM, never 4 AM, in both languages", () => {
    expect(timeLabel("23:59")).toBe("11:59 PM");
    for (const lang of ["en", "es"] as const) {
      expect(T.socialRules[lang].join(" ")).toContain("11:59 PM");
      expect(T.socialRules[lang].join(" ")).not.toContain("4:00 AM");
      expect(reasonText({ code: "ends_by_midnight" }, lang)).toContain("11:59 PM");
    }
  });
});
