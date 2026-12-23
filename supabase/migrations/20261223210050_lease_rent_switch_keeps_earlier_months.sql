-- Turning automatic rent on for a future lease marked every month before it as
-- billed, so the current lease could not bill them later. Only months whose due
-- date already passed are skipped now (ClickUp 1dfqjx71hkt).
DO $mig$
DECLARE
  v_def text := pg_get_functiondef('public.set_lease_rent_auto(uuid,boolean)'::regprocedure);
  v_old text := $old$    LOOP
      v_next := public._lease_rent_next(v_t.id, v_from, p_lease);
      EXIT WHEN v_next IS NULL OR (v_next->>'due_date')::date >= public._lease_today();
      v_from := ((v_next->>'rent_month')::date + interval '1 month')::date;
    END LOOP;
$old$;
  v_new text := $new$    IF v_from + (v_l.rent_due_day - 1) < public._lease_today() THEN
      v_from := (v_from + interval '1 month')::date;
    END IF;
$new$;
BEGIN
  IF position(v_new IN v_def) > 0 THEN RETURN; END IF;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'set_lease_rent_auto: expected text not found'; END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$mig$;
