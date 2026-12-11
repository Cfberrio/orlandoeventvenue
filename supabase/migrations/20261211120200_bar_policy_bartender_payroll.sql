-- 2026-12 bar policy (ClickUp 1dfqjx6yzpd): an hourly bartender is paid for
-- the booking's bartender window, the same way production staff fall back to
-- the package window.
--
-- populate_staff_payroll_items (hourly branch) already takes, in order: the
-- hours worked, the assignment's scheduled window, then the package window.
-- This adds one step before the package window: a bartender assignment
-- (public._staff_role_key = 'bartender') on a booking with bartender hours
-- uses bookings.bartender_start_time..bartender_end_time.
--
-- In-place patch of the live body (same technique as 20261201112000), so the
-- rest of the function stays exactly as deployed. Kept in its own file: if the
-- anchor is not found it raises and rolls back ONLY this change.
--
-- APPLY ORDER: after 20261211120000_bar_policy_bartender.sql (needs the
-- bartender columns). NOT APPLIED by the author. Idempotent.

DO $mig$
DECLARE
  v_def text;
  v_anchor text := $a$    IF v_hours = 0 AND v_assignment.booking_id IS NOT NULL THEN
      IF v_booking.package_start_time IS NOT NULL AND v_booking.package_end_time IS NOT NULL THEN$a$;
BEGIN
  v_def := pg_get_functiondef('public.populate_staff_payroll_items(uuid, boolean)'::regprocedure);
  IF position('bartender_start_time' IN v_def) > 0 THEN
    RETURN;  -- already patched
  END IF;
  IF position(v_anchor IN v_def) = 0 THEN
    RAISE EXCEPTION 'populate_staff_payroll_items: package-window anchor not found';
  END IF;
  v_def := replace(v_def, v_anchor, $b$    -- 2026-12 bar policy: a bartender is paid for the booking's bartender window.
    IF v_hours = 0 AND v_assignment.booking_id IS NOT NULL
       AND public._staff_role_key(v_assignment.assignment_role, v_assignment.assignment_type) = 'bartender'
       AND v_booking.bartender_start_time IS NOT NULL AND v_booking.bartender_end_time IS NOT NULL THEN
      v_hours := EXTRACT(EPOCH FROM (v_booking.bartender_end_time - v_booking.bartender_start_time)) / 3600.0;
      IF v_hours < 0 THEN v_hours := v_hours + 24; END IF;
    END IF;
$b$ || v_anchor);
  EXECUTE v_def;
END
$mig$;
