-- Full-day bookings cover the whole event day: 12:01 AM - 11:59 PM.
-- ClickUp 86e40ach2, Luis 2026-12-03: "1 AM - 11 PM is not a 24-hour
-- booking". The front (src/lib/dailyWindow.ts) and the edge functions
-- (_shared/guest-timeline.ts DAILY_START_TIME / DAILY_END_TIME) now store and
-- show 00:01-23:59. This migration moves the database side.
--
-- 1. admin_create_blocking_booking: admin external full-day bookings are
--    stored 00:01-23:59 instead of 01:00-23:00. (Internal ones store no
--    times, before and after; they render as "Full day".)
-- 2. get_access_code_for_reservation: the door code is released 1 hour
--    before the start (unchanged rule), but never before midnight of the
--    event day. Without the clamp a 00:01 start would release the code at
--    11:01 PM the night before, while the previous day's full-day guest is
--    still inside until 11:59 PM.
-- 3. Upcoming full-day bookings still stored 01:00-23:00 move to
--    00:01-23:59, so their Event Page, reminders and GHL fields say the same
--    as new bookings. Past bookings keep their history. Bookings with a custom
--    window (e.g. the 9 AM - 5 PM Wicker series) are untouched.
--    Applied 2026-12-03 to: OEV-54KW46 (12/11), OEV-S9F3FS (12/12),
--    OEV-E7AGJ5 (2027-01-16). Safe to re-run: run it again after the front
--    is published, so a full day booked in between is moved too. Their scheduled jobs and GHL calendar
--    appointments are rebuilt by calling the edge functions afterwards
--    (force_reschedule / sync-ghl-calendar), not from here.

-- ---------------------------------------------------------------------------
-- 1. admin_create_blocking_booking
-- ---------------------------------------------------------------------------
DO $mig$
DECLARE
  v_def text := pg_get_functiondef('public.admin_create_blocking_booking(jsonb)'::regprocedure);
  v_start_old text := $o$CASE WHEN v_type = 'hourly' THEN v_start ELSE time '01:00' END$o$;
  v_start_new text := $n$CASE WHEN v_type = 'hourly' THEN v_start ELSE time '00:01' END$n$;
  v_end_old text := $o$CASE WHEN v_type = 'hourly' THEN v_end ELSE time '23:00' END$o$;
  v_end_new text := $n$CASE WHEN v_type = 'hourly' THEN v_end ELSE time '23:59' END$n$;
BEGIN
  IF position(v_start_new IN v_def) > 0 AND position(v_end_new IN v_def) > 0 THEN
    RETURN; -- already applied
  END IF;
  IF (length(v_def) - length(replace(v_def, v_start_old, ''))) / length(v_start_old) <> 1
     OR (length(v_def) - length(replace(v_def, v_end_old, ''))) / length(v_end_old) <> 1 THEN
    RAISE EXCEPTION 'admin_create_blocking_booking: expected exactly one daily start/end literal';
  END IF;
  EXECUTE replace(replace(v_def, v_start_old, v_start_new), v_end_old, v_end_new);
END
$mig$;

-- ---------------------------------------------------------------------------
-- 2. get_access_code_for_reservation: release no earlier than event-day midnight
-- ---------------------------------------------------------------------------
DO $mig$
DECLARE
  v_def text := pg_get_functiondef('public.get_access_code_for_reservation(text, text)'::regprocedure);
  v_old text := $o$v_release := ((v_booking.event_date::text || ' ' || v_booking.start_time::text)::timestamp
                  AT TIME ZONE 'America/New_York') - interval '1 hour';$o$;
  v_new text := $n$v_release := GREATEST(
                  ((v_booking.event_date::text || ' ' || v_booking.start_time::text)::timestamp
                    AT TIME ZONE 'America/New_York') - interval '1 hour',
                  (v_booking.event_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'America/New_York');$n$;
BEGIN
  IF position(v_new IN v_def) > 0 THEN
    RETURN; -- already applied
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'get_access_code_for_reservation: expected exactly one release expression';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$mig$;

-- ---------------------------------------------------------------------------
-- 3. Upcoming full-day bookings on the old window
-- ---------------------------------------------------------------------------
UPDATE public.bookings
   SET start_time = time '00:01',
       end_time = time '23:59'
 WHERE booking_type = 'daily'
   AND start_time = time '01:00'
   AND end_time = time '23:00'
   AND event_date >= (now() AT TIME ZONE 'America/New_York')::date
   AND status NOT IN ('cancelled', 'declined');
