import { describe, expect, it } from "vitest";
import { addDaysISO, groupSeries, summarizeSeries, type SeriesDay } from "./seriesBalance";

const day = (over: Partial<SeriesDay>): SeriesDay => ({
  id: over.reservation_number || "x",
  series_id: "s1",
  reservation_number: "OEV-X",
  event_date: "2027-03-08",
  start_time: "09:00:00",
  balance_amount: 226.25,
  deposit_paid_at: "2026-12-03T15:19:41Z",
  balance_paid_at: null,
  status: "confirmed",
  lifecycle_status: "confirmed",
  ...over,
});

// Daniel Wicker's week (OEV-RUREA8 + 4 copies), as of 2026-12-04.
const week: SeriesDay[] = [
  day({ reservation_number: "OEV-32F6WM", event_date: "2027-03-12" }),
  day({ reservation_number: "OEV-RUREA8", event_date: "2027-03-08", balance_amount: "226.50" }),
  day({ reservation_number: "OEV-HTGH2M", event_date: "2027-03-09", balance_amount: 226 }),
  day({ reservation_number: "OEV-24TDJQ", event_date: "2027-03-10" }),
  day({ reservation_number: "OEV-NPHECJ", event_date: "2027-03-11" }),
];

describe("summarizeSeries", () => {
  it("one balance for the week, due two weeks before the first day", () => {
    const s = summarizeSeries(week)!;
    expect(s.openBalance).toBe(1131.25);
    expect(s.openDays).toBe(5);
    expect(s.firstDay.reservation_number).toBe("OEV-RUREA8");
    expect(s.lastDay.reservation_number).toBe("OEV-32F6WM");
    expect(s.dueDate).toBe("2027-02-22");
    expect(s.fullyPaid).toBe(false);
    expect(s.unpaidFirstDays).toBe(0);
  });

  it("days without the first payment are not in the open balance", () => {
    const s = summarizeSeries([...week.slice(0, 4), day({ reservation_number: "OEV-NPHECJ", event_date: "2027-03-11", deposit_paid_at: null })])!;
    expect(s.unpaidFirstDays).toBe(1);
    expect(s.openBalance).toBe(905);
  });

  it("ignores cancelled days and reports fully paid", () => {
    const paid = week.map((d) => ({ ...d, balance_paid_at: "2027-02-22T15:00:00Z" }));
    const s = summarizeSeries([...paid, day({ reservation_number: "OEV-C", event_date: "2027-03-13", status: "cancelled" })])!;
    expect(s.days).toHaveLength(5);
    expect(s.fullyPaid).toBe(true);
    expect(s.openBalance).toBe(0);
  });

  it("null when every day is cancelled", () => {
    expect(summarizeSeries([day({ status: "cancelled" })])).toBeNull();
  });
});

describe("groupSeries", () => {
  it("groups by series and skips singles and bookings without series", () => {
    const g = groupSeries([...week, day({ series_id: null }), day({ series_id: "solo" })]);
    expect([...g.keys()]).toEqual(["s1"]);
    expect(g.get("s1")!.openBalance).toBe(1131.25);
  });
});

describe("addDaysISO", () => {
  it("crosses month boundaries", () => {
    expect(addDaysISO("2027-03-08", -14)).toBe("2027-02-22");
    expect(addDaysISO("2027-01-01", -1)).toBe("2026-12-31");
  });
});
