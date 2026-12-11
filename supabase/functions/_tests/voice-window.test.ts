import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { blockConflicts, isWindowAvailable, type VoiceBlock } from "../_shared/voice-window.ts";

// D&R lease block added 2026-12-11: Mon–Thu 17:00–23:00 (hourly, with times).
const LEASE: VoiceBlock = {
  start_date: "2026-12-14",
  end_date: "2026-12-14",
  block_type: "hourly",
  start_time: "17:00:00",
  end_time: "23:00:00",
};
const ALL_DAY: VoiceBlock = { start_date: "2026-12-15", end_date: "2026-12-16", block_type: "daily" };

describe("voice-availability block overlap", () => {
  it("an all-day block closes every window on its dates", () => {
    expect(isWindowAvailable("2026-12-15", "10:00", "14:00", [], [ALL_DAY])).toBe(false);
    expect(isWindowAvailable("2026-12-16", "00:01", "23:59", [], [ALL_DAY])).toBe(false);
    expect(isWindowAvailable("2026-12-17", "10:00", "14:00", [], [ALL_DAY])).toBe(true);
  });

  it("a blackout (no times) closes the whole day", () => {
    const blackout: VoiceBlock = { start_date: "2026-12-14", end_date: "2026-12-14", block_type: "blackout" };
    expect(isWindowAvailable("2026-12-14", "09:00", "11:00", [], [blackout])).toBe(false);
  });

  it("an hourly block closes a window that overlaps it", () => {
    expect(isWindowAvailable("2026-12-14", "15:00", "19:00", [], [LEASE])).toBe(false);
    expect(isWindowAvailable("2026-12-14", "18:00", "20:00", [], [LEASE])).toBe(false);
  });

  it("an hourly block leaves a non-overlapping window open (lease 17–23 vs 10–14)", () => {
    expect(isWindowAvailable("2026-12-14", "10:00", "14:00", [], [LEASE])).toBe(true);
  });

  it("touching edges do not overlap", () => {
    expect(blockConflicts(LEASE, "2026-12-14", "13:00", "17:00")).toBe(false);
    expect(isWindowAvailable("2026-12-14", "13:00", "17:00", [], [LEASE])).toBe(true);
  });

  it("a daily request on a day with an hourly block is closed", () => {
    expect(isWindowAvailable("2026-12-14", "00:01", "23:59", [], [LEASE])).toBe(false);
  });

  it("an hourly block missing its times is treated as all-day", () => {
    const noTimes: VoiceBlock = { ...LEASE, start_time: null, end_time: null };
    expect(isWindowAvailable("2026-12-14", "10:00", "12:00", [], [noTimes])).toBe(false);
  });

  it("bookings still conflict as before", () => {
    const bookings = [{ event_date: "2026-12-14", start_time: "12:00:00", end_time: "16:00:00", booking_type: "hourly" }];
    expect(isWindowAvailable("2026-12-14", "15:00", "17:00", bookings, [])).toBe(false);
    expect(isWindowAvailable("2026-12-14", "16:00", "17:00", bookings, [])).toBe(true);
    expect(isWindowAvailable("2026-12-14", "09:00", "10:00", [{ ...bookings[0], booking_type: "daily" }], [])).toBe(false);
  });

  it("voice-availability reads block times and uses the shared helper", () => {
    const src = readFileSync("supabase/functions/voice-availability/index.ts", "utf8");
    expect(src).toContain("start_date, end_date, block_type, start_time, end_time");
    expect(src).toContain('from "../_shared/voice-window.ts"');
    expect(src).not.toMatch(/function isWindowAvailable/);
  });
});
