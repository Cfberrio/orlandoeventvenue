/**
 * Full-day window (ClickUp 86e40ach2, Luis 2026-12-03): a full-day booking
 * covers the whole event day, 12:01 AM - 11:59 PM, everywhere a guest sees it.
 * It used to be stored 01:00-23:00 and read "1 AM - 11 PM".
 *
 * Guards:
 * - front (src/lib/dailyWindow.ts) and edge (_shared/guest-timeline.ts) agree;
 * - emails / GHL fields render the stored window as 12:01 AM - 11:59 PM;
 * - the booking insert, the admin RPC and the GHL calendar invite use it;
 * - no "1 AM - 11 PM" copy is left on the booking page or in the AI facts.
 *
 * Run: bun run test:edge
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as front from "../../../src/lib/dailyWindow.ts";
import {
  DAILY_END_TIME,
  DAILY_START_TIME,
  bookingTypeLabel,
  eventTimeRange,
  reminderAnchorTime,
} from "../_shared/guest-timeline.ts";

const root = resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("daily window: one value front and edge", () => {
  it("front and edge constants are the same times", () => {
    expect(DAILY_START_TIME.slice(0, 5)).toBe(front.DAILY_START_TIME);
    expect(DAILY_END_TIME.slice(0, 5)).toBe(front.DAILY_END_TIME);
    expect(front.DAILY_START_TIME).toBe("00:01");
    expect(front.DAILY_END_TIME).toBe("23:59");
    expect(front.DAILY_WINDOW_LABEL).toBe("12:01 AM – 11:59 PM");
  });

  it("emails and GHL fields read 12:01 AM - 11:59 PM", () => {
    expect(bookingTypeLabel("daily", DAILY_START_TIME, DAILY_END_TIME)).toBe("Full Day (12:01 AM - 11:59 PM)");
    expect(eventTimeRange("00:01:00", "23:59:00")).toBe("12:01 AM - 11:59 PM");
  });

  it("daily reminders still anchor at 10 AM, not at 12:01 AM", () => {
    expect(reminderAnchorTime("daily", DAILY_START_TIME)).toBe("10:00:00");
  });
});

describe("daily window: every writer uses it", () => {
  it("the website booking insert stores the constants", () => {
    const src = read("src/hooks/useCreateBooking.ts");
    expect(src).toContain('formData.startTime : DAILY_START_TIME');
    expect(src).toContain('formData.endTime : DAILY_END_TIME');
    expect(src).not.toMatch(/"01:00"|"23:00"/);
  });

  it("the admin RPC migration moves internal/external full days to 00:01-23:59", () => {
    const sql = read("supabase/migrations/20261203220000_daily_window_full_day.sql");
    expect(sql).toContain("ELSE time '00:01' END");
    expect(sql).toContain("ELSE time '23:59' END");
    // door code never released before midnight of the event day
    expect(sql).toMatch(/GREATEST\([\s\S]*' 00:00:00'/);
  });

  it("the GHL calendar invite covers 12:01 AM - 11:59 PM for full days", () => {
    const src = read("supabase/functions/sync-ghl-calendar/index.ts");
    const daily = src.slice(src.indexOf('booking.booking_type === "daily"'), src.indexOf("const startISO"));
    expect(daily).toContain("startTimeStr = DAILY_START_TIME");
    expect(daily).toContain("endTimeStr = DAILY_END_TIME");
    expect(daily).not.toContain('"00:00:00"');
    expect(daily).not.toContain('"23:59:59"');
  });
});

describe("daily window: no 1 AM - 11 PM copy left", () => {
  const files = [
    "src/components/booking/BookingTypeStep.tsx",
    "src/components/booking/SummaryStep.tsx",
    "src/components/home/PricingSection.tsx",
    "supabase/functions/_shared/venue-facts.ts",
  ];
  for (const f of files) {
    it(f, () => {
      const src = read(f);
      expect(src).not.toMatch(/\b(1 AM|11 PM|1:00 AM|11:00 PM)/);
    });
  }

  it("the AI agents quote the new window", () => {
    expect(read("supabase/functions/_shared/venue-facts.ts")).toContain("12:01 AM to 11:59 PM");
  });
});
