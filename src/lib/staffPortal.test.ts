import { describe, expect, it } from "vitest";
import { sortPast, sortUpcoming } from "./staffPortal";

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
