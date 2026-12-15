-- 1dfqjx6yzpd: _booking_slot_conflict skipped every availability block without a
-- booking (leases, manual holds) when p_ignore was NULL, because
-- "NULL IS DISTINCT FROM NULL" is false. admin_create_blocking_booking always
-- calls it that way, so the database did not stop an admin booking over the
-- FCG or D&R lease hours. The admin screens already refuse those hours; this
-- makes the database agree with them. Idempotent; grants are unchanged.
DO $mig$
DECLARE
  v_def text;
  v_old text := 'AND ab.booking_id IS DISTINCT FROM p_ignore';
  v_new text := 'AND (p_ignore IS NULL OR ab.booking_id IS DISTINCT FROM p_ignore)';
BEGIN
  SELECT pg_get_functiondef('public._booking_slot_conflict(date,date,text,time,time,uuid)'::regprocedure) INTO v_def;
  IF position(v_new IN v_def) > 0 THEN RETURN; END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION '_booking_slot_conflict: expected exactly one block clause to replace';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END $mig$;
