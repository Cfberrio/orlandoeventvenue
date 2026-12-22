// Marketing send window for the Planning Kit drip (ClickUp 1dfqjx71bpc,
// Luis 2026-12-22): follow-up emails go out only between 9 AM and 7 PM
// Orlando time. Before this, Email 2 and Email 3 went out at the lead's signup
// clock time, so a 5:11 AM signup got Email 2 (since retired) at 5:15 AM and Email 3 at
// 5:15 AM the next day. The GHL workflow "Popup – SMS only (A)" carries the
// same window for the SMS half, so both halves wait for the same 9 AM.
//
// Pure (no Deno imports) so the edge vitest suite can run it.

export const SEND_WINDOW_TIMEZONE = "America/New_York";
export const SEND_WINDOW_START_HOUR = 9; // 9:00 AM, inclusive
export const SEND_WINDOW_END_HOUR = 19; // 7:00 PM, exclusive

/** Hour of day (0-23) in Orlando for the given instant, DST-aware. */
export function orlandoHour(now: Date): number {
  const hour = new Intl.DateTimeFormat("en-US", {
    timeZone: SEND_WINDOW_TIMEZONE,
    hour: "numeric",
    hourCycle: "h23",
  }).format(now);
  return Number(hour) % 24;
}

/** True when a marketing email may go out now (9:00 AM to 6:59 PM Orlando). */
export function isWithinSendWindow(now: Date): boolean {
  const hour = orlandoHour(now);
  return hour >= SEND_WINDOW_START_HOUR && hour < SEND_WINDOW_END_HOUR;
}
