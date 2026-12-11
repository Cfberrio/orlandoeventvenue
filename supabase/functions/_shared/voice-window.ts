// Pure availability check used by voice-availability (no Deno imports, so the
// edge vitest suite can run it).
//
// An availability block without times, or of any type other than "hourly"
// (daily blocks, blackout dates), closes the whole day. An hourly block with a
// start and end time closes only its own window, with the same overlap rule as
// voice-check-availability: requestStart < blockEnd && requestEnd > blockStart
// (touching edges do not overlap). Before 2026-12-11 every block here was
// treated as all-day, so the Mon–Thu 17:00–23:00 D&R lease blocks would have
// closed those days entirely for the phone agent.

export interface VoiceBlock {
  start_date: string;
  end_date: string;
  block_type: string;
  start_time?: string | null;
  end_time?: string | null;
}

export interface VoiceBooking {
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  booking_type: string;
}

export function timeToMinutes(time: string): number {
  const [h, m] = String(time).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** True when the block makes the requested window on `date` unavailable. */
export function blockConflicts(block: VoiceBlock, date: string, start: string, end: string): boolean {
  if (date < block.start_date || date > block.end_date) return false;
  if (block.block_type !== "hourly" || !block.start_time || !block.end_time) return true;
  const reqStart = timeToMinutes(start);
  const reqEnd = timeToMinutes(end);
  return reqStart < timeToMinutes(block.end_time) && reqEnd > timeToMinutes(block.start_time);
}

export function isWindowAvailable(
  requestedDate: string,
  requestedStart: string,
  requestedEnd: string,
  bookings: VoiceBooking[],
  blocks: VoiceBlock[],
): boolean {
  for (const block of blocks) {
    if (blockConflicts(block, requestedDate, requestedStart, requestedEnd)) {
      console.log(`[Check] ${requestedDate} ${requestedStart}-${requestedEnd} blocked by ${block.block_type} block`);
      return false;
    }
  }

  for (const booking of bookings) {
    if (booking.event_date !== requestedDate) continue;
    if (booking.booking_type === "daily") {
      console.log(`[Check] Date ${requestedDate} has daily booking`);
      return false;
    }
    if (booking.start_time && booking.end_time) {
      const bookingStart = timeToMinutes(booking.start_time);
      const bookingEnd = timeToMinutes(booking.end_time);
      if (timeToMinutes(requestedStart) < bookingEnd && timeToMinutes(requestedEnd) > bookingStart) {
        console.log(`[Check] Time overlap: requested ${requestedStart}-${requestedEnd} conflicts with ${booking.start_time}-${booking.end_time}`);
        return false;
      }
    }
  }

  return true;
}
