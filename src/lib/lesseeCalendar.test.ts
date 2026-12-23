import { describe, expect, it } from "vitest";
import { addDays, addMonths, daysBetween, entriesByDay, moveAnchor, rangeTitle, visibleRange } from "./lesseeCalendar";
import type { CalendarEntry } from "./lesseePortal";

const entry = (over: Partial<CalendarEntry>): CalendarEntry => ({
  type: "regular", status: "approved", date: "2027-01-05", end_date: "2027-01-05",
  start: "17:00", end: "23:59", all_day: false, ends_next_day: false, ...over,
});

describe("lessee calendar dates", () => {
  it("shows Sunday to Saturday and whole weeks in a month", () => {
    expect(visibleRange("week", "2026-12-23")).toEqual({ from: "2026-12-20", to: "2026-12-26" });
    expect(visibleRange("month", "2026-12-23")).toEqual({ from: "2026-11-29", to: "2027-01-02" });
    // The server refuses more than 45 days: the longest grid is 6 weeks.
    const long = visibleRange("month", "2027-05-10");
    expect(daysBetween(long.from, long.to)).toHaveLength(42);
  });

  it("moves across years, short months and the clock change", () => {
    expect(moveAnchor("month", "2026-12-23", 1)).toBe("2027-01-01");
    expect(moveAnchor("week", "2026-12-30", 1)).toBe("2027-01-06");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addDays("2027-03-13", 2)).toBe("2027-03-15");
  });

  it("repeats a multi-day entry on each visible day only", () => {
    const by = entriesByDay([entry({ type: "closed", date: "2026-12-30", end_date: "2027-01-04", all_day: true, start: null, end: null })], "2027-01-03", "2027-01-09");
    expect(Object.keys(by)).toEqual(["2027-01-03", "2027-01-04"]);
  });

  it("orders a day by start time, all-day first", () => {
    const by = entriesByDay([entry({}), entry({ start: "08:00", type: "busy" }), entry({ all_day: true, type: "closed" })], "2027-01-03", "2027-01-09");
    expect(by["2027-01-05"].map((e) => e.type)).toEqual(["closed", "busy", "regular"]);
  });

  it("titles in both languages", () => {
    expect(rangeTitle("month", "2027-01-05", "en")).toBe("January 2027");
    expect(rangeTitle("month", "2027-01-05", "es")).toBe("Enero de 2027");
    expect(rangeTitle("week", "2026-12-30", "en")).toBe("Dec 27 – Jan 2, 2027");
  });
});
