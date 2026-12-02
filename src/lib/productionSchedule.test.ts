import { describe, expect, it } from "vitest";
import {
  formatBytes,
  momentTimeLabel,
  moveMoment,
  newMoment,
  normalizeMoments,
  resolveFileType,
  scheduleErrorMessage,
  scheduleProblems,
  scheduleStatusLabel,
  sortByTime,
  toSavePayload,
  type ScheduleData,
} from "./productionSchedule";

const data = (over: Partial<ScheduleData> = {}): ScheduleData => ({
  items: [{ ...newMoment("video"), title: "Intro video", start_time: "18:15" }],
  audio_needed: true,
  lighting_preset: "dimmed",
  lighting_notes: "",
  general_notes: "",
  contact_phone: "",
  ...over,
});

describe("normalizeMoments", () => {
  it("drops junk and keeps valid fields", () => {
    const out = normalizeMoments([
      null,
      "x",
      { id: "a", kind: "music", title: "Songs", start_time: "25:00", end_time: "22:00", files: [{ path: "p", name: "n", size: 3 }, { nope: 1 }] },
      { kind: "weird" },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: "a", kind: "music", start_time: null, end_time: "22:00" });
    expect(out[0].files).toEqual([{ path: "p", name: "n", size: 3, type: "" }]);
    expect(out[1].kind).toBe("other");
    expect(normalizeMoments("nope")).toEqual([]);
  });
});

describe("scheduleProblems", () => {
  it("passes a complete schedule", () => {
    expect(scheduleProblems(data())).toEqual([]);
  });
  it("lists what is missing", () => {
    const p = scheduleProblems(
      data({ items: [{ ...newMoment(), link: "youtube.com/x" }], audio_needed: null, lighting_preset: "custom" }),
    );
    expect(p).toContain("Moment 1: Add a short description.");
    expect(p.some((x) => x.includes("http"))).toBe(true);
    expect(p).toContain("Tell us if you need audio through the venue speakers.");
    expect(p).toContain("Describe the custom lighting you want.");
    expect(scheduleProblems(data({ items: [] }))).toContain("Add at least one moment.");
  });
});

describe("ordering", () => {
  const a = { ...newMoment(), id: "a", start_time: "20:00" };
  const b = { ...newMoment(), id: "b", start_time: null };
  const c = { ...newMoment(), id: "c", start_time: "18:00" };
  it("moves within bounds", () => {
    expect(moveMoment([a, b, c], 0, -1).map((m) => m.id)).toEqual(["a", "b", "c"]);
    expect(moveMoment([a, b, c], 0, 1).map((m) => m.id)).toEqual(["b", "a", "c"]);
  });
  it("sorts timed moments first", () => {
    expect(sortByTime([a, b, c]).map((m) => m.id)).toEqual(["c", "a", "b"]);
  });
});

describe("labels", () => {
  it("formats times and sizes", () => {
    expect(momentTimeLabel({ start_time: "18:00", end_time: "22:00", duration_min: null })).toBe("6:00 PM – 10:00 PM");
    expect(momentTimeLabel({ start_time: "18:15", end_time: null, duration_min: 2 })).toBe("6:15 PM · 2 min");
    expect(momentTimeLabel({ start_time: null, end_time: null, duration_min: null })).toBe("Any time");
    expect(formatBytes(500 * 1024 * 1024)).toBe("500 MB");
    expect(formatBytes(1536)).toBe("1.5 KB");
  });
  it("maps statuses and errors", () => {
    expect(scheduleStatusLabel({ status: "submitted" }).tone).toBe("submitted");
    expect(scheduleStatusLabel({ status: "not_started", request_last_sent_at: "2026-12-01" }).tone).toBe("sent");
    expect(scheduleStatusLabel({}).tone).toBe("none");
    expect(scheduleErrorMessage("editing_closed")).toMatch(/24 hours/);
    expect(scheduleErrorMessage("no_production_package")).toMatch(/production package/);
  });
  it("resolves file types by extension when the browser omits them", () => {
    expect(resolveFileType({ name: "a.MOV", type: "" })).toBe("video/quicktime");
    expect(resolveFileType({ name: "a.mp4", type: "video/mp4" })).toBe("video/mp4");
    expect(resolveFileType({ name: "a.exe", type: "" })).toBeNull();
  });
});

describe("toSavePayload", () => {
  it("trims and nulls empty values", () => {
    const p = toSavePayload(data({ items: [{ ...newMoment(), title: "  X ", link: "  ", start_time: "" as unknown as null }] }));
    const item = (p.items as Array<Record<string, unknown>>)[0];
    expect(item.title).toBe("X");
    expect(item.link).toBeNull();
    expect(item.start_time).toBeNull();
  });
});
