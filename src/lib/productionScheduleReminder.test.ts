import { describe, expect, it } from "vitest";
import { reminderBlockedReason } from "@/lib/productionSchedule";

const NOW = new Date("2026-12-07T18:00:00Z");

describe("reminderBlockedReason", () => {
  it("allows a first reminder", () => {
    expect(reminderBlockedReason(null, NOW)).toBeNull();
    expect(reminderBlockedReason({ request_last_sent_at: null }, NOW)).toBeNull();
  });
  it("blocks for 12 hours after the last email", () => {
    expect(reminderBlockedReason({ request_last_sent_at: "2026-12-07T10:00:00Z" }, NOW)).toMatch(/12 hours/);
  });
  it("allows again after 12 hours", () => {
    expect(reminderBlockedReason({ request_last_sent_at: "2026-12-07T05:59:00Z" }, NOW)).toBeNull();
  });
});
