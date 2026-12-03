import { describe, expect, it } from "vitest";
import { sortPast, sortUpcoming, staffWorkState } from "./staffPortal";

const row = (id: string, event_date: string, start_time: string | null = null) => ({ id, event_date, start_time });

describe("sortUpcoming", () => {
  it("orders by event date, soonest first", () => {
    const rows = [row("b", "2026-12-20"), row("a", "2026-12-01"), row("c", "2027-01-05")];
    expect(sortUpcoming(rows).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("orders the same day by start time, unknown start last", () => {
    const rows = [row("late", "2026-12-01", "19:00:00"), row("none", "2026-12-01"), row("early", "2026-12-01", "09:30:00")];
    expect(sortUpcoming(rows).map((r) => r.id)).toEqual(["early", "late", "none"]);
  });

  it("does not mutate the input", () => {
    const rows = [row("b", "2026-12-20"), row("a", "2026-12-01")];
    sortUpcoming(rows);
    expect(rows.map((r) => r.id)).toEqual(["b", "a"]);
  });
});

describe("sortPast", () => {
  it("orders newest first", () => {
    const rows = [row("old", "2026-10-01"), row("new", "2026-11-28", "18:00:00"), row("mid", "2026-11-02")];
    expect(sortPast(rows).map((r) => r.id)).toEqual(["new", "mid", "old"]);
  });
});

describe("staffWorkState", () => {
  const ev = (over: Partial<{ event_date: string; start_time: string | null; end_time: string | null; lifecycle_status: string }> = {}) => ({
    event_date: "2026-12-05",
    start_time: "19:00:00",
    end_time: "23:00:00",
    lifecycle_status: "pre_event_ready",
    ...over,
  });

  it("is upcoming before the event ends (Orlando time)", () => {
    // 2026-12-05 22:59 EST = 2026-12-06 03:59 UTC
    expect(staffWorkState(ev(), new Date("2026-12-06T03:59:00Z"))).toBe("upcoming");
  });

  it("is done once the event end has passed, the same day", () => {
    // 23:00 EST = 04:00 UTC next day
    expect(staffWorkState(ev(), new Date("2026-12-06T04:00:00Z"))).toBe("done");
  });

  it("is done when the office moved the booking past the event", () => {
    expect(staffWorkState(ev({ lifecycle_status: "post_event" }), new Date("2026-12-01T12:00:00Z"))).toBe("done");
    expect(staffWorkState(ev({ lifecycle_status: "closed_review_complete" }), new Date("2026-12-01T12:00:00Z"))).toBe("done");
  });

  it("treats an end before the start as the next morning", () => {
    const overnight = ev({ start_time: "20:00:00", end_time: "02:00:00" });
    // 2026-12-06 01:00 EST = 06:00 UTC: still running
    expect(staffWorkState(overnight, new Date("2026-12-06T06:00:00Z"))).toBe("upcoming");
    // 02:00 EST = 07:00 UTC
    expect(staffWorkState(overnight, new Date("2026-12-06T07:00:00Z"))).toBe("done");
  });

  it("without an end time, the event lasts until the end of its day", () => {
    const noEnd = ev({ start_time: null, end_time: null });
    expect(staffWorkState(noEnd, new Date("2026-12-06T04:30:00Z"))).toBe("upcoming");
    expect(staffWorkState(noEnd, new Date("2026-12-06T05:00:00Z"))).toBe("done");
  });
});
