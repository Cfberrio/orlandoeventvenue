-- The Lessee Dashboard shows lease_hours_requests.reason to the lessee, and our
-- own notes there named another client's booking and a ClickUp task (found
-- 2026-12-23, ClickUp 1dfqjx71hkt). The booking keeps the link: its
-- lease_hours_released event stores the request id.

DO $$
DECLARE
  v_def text := pg_get_functiondef('public.reschedule_booking_releasing_lease(uuid,date,text,text,text,uuid,uuid[])'::regprocedure);
  v_new text := replace(v_def, $o$format('Freed by the office to reschedule booking %s.', v_ref)$o$, $n$'Freed by the OEV office.'$n$);
BEGIN
  IF v_new <> v_def THEN
    EXECUTE v_new;
  ELSIF position('Freed by the OEV office.' in v_def) = 0 THEN
    RAISE EXCEPTION 'reschedule_booking_releasing_lease changed: update this migration';
  END IF;
END $$;

UPDATE public.lease_hours_requests SET reason = 'Freed by the OEV office.'
 WHERE contact_name = 'OEV office' AND reason LIKE 'Freed by the office to reschedule booking %';
UPDATE public.lease_hours_requests SET reason = 'Holiday.'
 WHERE contact_name = 'OEV office' AND reason LIKE 'Holiday, confirmed by Luis on Dec 18 (ClickUp %';
