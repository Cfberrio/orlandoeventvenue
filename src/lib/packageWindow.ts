// Package hours must sit inside the event window (E-1, ClickUp 86e40ach2).
//
// MUST stay byte-identical to src/lib/packageWindow.ts (the admin dialog
// validates as the office types; update-booking-services re-checks on the
// server; admin_apply_booking_services checks again in the database). A test
// enforces the two files match.
//
// The original audit example: an event booked 12:00-14:00 whose package was
// charged 12:00-16:00. Admins may set any length (no 4-hour minimum, same as
// Configure Production); only the window is enforced.

export interface PackageWindowInput {
  package: string | null | undefined;
  packageStartTime: string | null | undefined;
  packageEndTime: string | null | undefined;
}

export interface EventWindow {
  startTime: string | null | undefined;
  endTime: string | null | undefined;
}

function minutesOf(time: string | null | undefined): number | null {
  if (!time) return null;
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(time).trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

function hhmm(time: string | null | undefined): string {
  return String(time ?? "").slice(0, 5);
}

/** null when valid; otherwise a sentence for the office. */
export function packageWindowError(input: PackageWindowInput, event: EventWindow): string | null {
  const pkg = input.package || "none";
  if (pkg === "none") return null;
  const start = minutesOf(input.packageStartTime);
  const end = minutesOf(input.packageEndTime);
  if (start == null || end == null) return "The package needs a start and an end time.";
  if (end <= start) return "The package end time must be after its start time.";
  const evStart = minutesOf(event.startTime);
  const evEnd = minutesOf(event.endTime);
  if (evStart != null && evEnd != null && evEnd > evStart && (start < evStart || end > evEnd)) {
    return `Package hours (${hhmm(input.packageStartTime)} - ${hhmm(input.packageEndTime)}) must be inside the event window (${hhmm(event.startTime)} - ${hhmm(event.endTime)}).`;
  }
  return null;
}

/** Package length in hours (0 when there is no valid window). */
export function packageHours(input: PackageWindowInput): number {
  if ((input.package || "none") === "none") return 0;
  const start = minutesOf(input.packageStartTime);
  const end = minutesOf(input.packageEndTime);
  if (start == null || end == null || end <= start) return 0;
  return (end - start) / 60;
}
