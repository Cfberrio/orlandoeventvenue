-- Bar policy (1dfqjx6yzpd), review fix: rescheduling must carry the
-- bartender window with the event.
--
-- reschedule_booking moved the event and clamped the package window but left
-- bartender_start_time/bartender_end_time on the old hours, so a booking moved
-- to 2-6 PM could keep a 7-10 PM bartender: outside the reservation, still
-- charged, and paid in payroll for hours nobody works.
--
-- Rule (the bartender price is already in total_amount, so its LENGTH never
-- changes here):
--   * still fits inside the new reservation -> kept as is;
--   * otherwise shifted by the same amount as the event start, if that fits;
--   * neither fits -> the reschedule is refused with a clear message (change
--     the bartender hours in Edit services first, which re-prices them).
-- Daily bookings without explicit times use the full-day window
-- 00:01-23:59 (src/lib/dailyWindow.ts).
--
-- In-place anchored patch of the live body (same technique as
-- 20261119150000 L2-17 and 20261201112000), so the later patches to
-- reschedule_booking are kept. Idempotent; fails loudly if anchors moved.
DO $mig$
DECLARE
  v_def text := pg_get_functiondef('public.reschedule_booking(uuid,date,text,text,text,uuid)'::regprocedure);

  v_decl_old text := $o$  v_staff_review_id uuid;
BEGIN
$o$;
  v_decl_new text := $n$  v_staff_review_id uuid;
  -- Bar policy: bartender window follows the event
  v_new_bt_start time;
  v_new_bt_end time;
  v_bt_rs time;
  v_bt_re time;
  v_bt_old_rs time;
  v_bt_s interval;
  v_bt_e interval;
BEGIN
$n$;

  -- Live body has no "Capture old values" comment: anchor on the statement.
  v_logic_anchor text := $o$  v_old_values := jsonb_build_object($o$;
  v_logic text := $n$  -- Bar policy (1dfqjx6yzpd): the bartender window moves with the event and
  -- keeps its length (its price is already in the total). Kept if it still
  -- fits, else shifted like the event start; refused if neither fits.
  v_new_bt_start := v_booking.bartender_start_time;
  v_new_bt_end := v_booking.bartender_end_time;
  IF COALESCE(v_booking.alcohol_served, false)
     AND v_booking.bartender_start_time IS NOT NULL
     AND v_booking.bartender_end_time IS NOT NULL THEN
    v_bt_rs := COALESCE(v_target_start::time,
      CASE WHEN v_booking.booking_type = 'daily' THEN time '00:01' END);
    v_bt_re := COALESCE(v_target_end::time,
      CASE WHEN v_booking.booking_type = 'daily' THEN time '23:59' END);
    IF v_bt_rs IS NULL OR v_bt_re IS NULL OR v_bt_re <= v_bt_rs THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'bartender_window_outside',
        'message', 'This booking has bartender hours: give the new event a start and end time that contain them, or change the bartender hours in Edit services first'
      );
    END IF;
    IF NOT (v_booking.bartender_start_time >= v_bt_rs AND v_booking.bartender_end_time <= v_bt_re) THEN
      v_bt_old_rs := COALESCE(v_booking.start_time,
        CASE WHEN v_booking.booking_type = 'daily' THEN time '00:01' END);
      v_bt_s := NULL;
      IF v_bt_old_rs IS NOT NULL THEN
        -- Interval arithmetic: a time + interval would wrap past midnight.
        v_bt_s := (v_booking.bartender_start_time - time '00:00') + (v_bt_rs - v_bt_old_rs);
        v_bt_e := (v_booking.bartender_end_time - time '00:00') + (v_bt_rs - v_bt_old_rs);
      END IF;
      IF v_bt_s IS NULL
         OR v_bt_s < (v_bt_rs - time '00:00')
         OR v_bt_e > (v_bt_re - time '00:00') THEN
        RETURN jsonb_build_object(
          'ok', false,
          'error', 'bartender_window_outside',
          'message', format('The bartender hours (%s-%s) do not fit inside the new event time (%s-%s). Change the bartender hours in Edit services first, then reschedule',
            to_char(v_booking.bartender_start_time, 'HH12:MI AM'), to_char(v_booking.bartender_end_time, 'HH12:MI AM'),
            to_char(v_bt_rs, 'HH12:MI AM'), to_char(v_bt_re, 'HH12:MI AM'))
        );
      END IF;
      v_new_bt_start := time '00:00' + v_bt_s;
      v_new_bt_end := time '00:00' + v_bt_e;
    END IF;
  END IF;

$n$;

  v_audit_old text := $o$    'package_end_time', v_booking.package_end_time::text
  );$o$;
  v_audit_new text := $n$    'package_end_time', v_booking.package_end_time::text,
    'bartender_start_time', v_booking.bartender_start_time::text,
    'bartender_end_time', v_booking.bartender_end_time::text
  );$n$;

  v_upd_old text := $o$    package_end_time = v_new_pkg_end,
$o$;
  v_upd_new text := $n$    package_end_time = v_new_pkg_end,
    bartender_start_time = v_new_bt_start,
    bartender_end_time = v_new_bt_end,
$n$;

  v_anchor text;
BEGIN
  IF position('bartender_window_outside' IN v_def) > 0 THEN
    RETURN; -- already applied
  END IF;
  FOREACH v_anchor IN ARRAY ARRAY[v_decl_old, v_logic_anchor, v_audit_old, v_upd_old] LOOP
    IF position(v_anchor IN v_def) = 0 THEN
      RAISE EXCEPTION 'reschedule_booking changed; anchor not found: %', left(v_anchor, 60);
    END IF;
    IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN
      RAISE EXCEPTION 'reschedule_booking anchor is not unique: %', left(v_anchor, 60);
    END IF;
  END LOOP;
  v_def := replace(v_def, v_decl_old, v_decl_new);
  v_def := replace(v_def, v_logic_anchor, v_logic || v_logic_anchor);
  v_def := replace(v_def, v_audit_old, v_audit_new);
  v_def := replace(v_def, v_upd_old, v_upd_new);
  EXECUTE v_def;
END
$mig$;
