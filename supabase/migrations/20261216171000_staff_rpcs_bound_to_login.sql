-- S-10 / OEV Ops phase 6, step 2 of 3 (ClickUp 1dfqjx6wk8w).
-- The staff functions trusted the p_staff_id sent by the browser, so anyone
-- with the public key and a staff id could answer, unassign or read pay as
-- that person. Now the id must belong to the signed-in account.
-- Staff have signed in with an emailed code since 2026-11-30, so the published
-- site and the iPhone build keep working. Safe to apply before publishing.

CREATE OR REPLACE FUNCTION public._is_staff_caller(p_staff_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_role text := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
BEGIN
  -- Same rule as _assert_admin_or_service: no JWT means a direct database call.
  IF v_role IS NULL OR v_role = 'service_role' THEN
    RETURN true;
  END IF;
  IF v_role <> 'authenticated' OR auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.has_role(auth.uid(), 'admin'::app_role)
    OR EXISTS (
      SELECT 1 FROM public.staff_members sm
      WHERE sm.id = p_staff_id AND sm.user_id = auth.uid() AND sm.is_active
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public._assert_staff_caller(p_staff_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public._is_staff_caller(p_staff_id) THEN
    RAISE EXCEPTION 'Your staff session is not valid; sign in again' USING ERRCODE = '42501';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public._is_staff_caller(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._assert_staff_caller(uuid) FROM PUBLIC, anon, authenticated;

-- Add the check to the live definitions, so no other rule in them changes.
DO $patch$
DECLARE
  v_fn regprocedure;
  v_def text;
  v_new text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public.staff_get_paid_addons(uuid,uuid)',
    'public.staff_get_standalone_cleaning_report(uuid,uuid)',
    'public.staff_mark_bar_contacted(uuid,uuid)',
    'public.staff_respond_to_assignment(uuid,uuid,text)',
    'public.staff_submit_cleaning_report(uuid,uuid,jsonb)',
    'public.staff_submit_standalone_cleaning_report(uuid,uuid,jsonb)',
    'public.staff_unassign_self(uuid,uuid)',
    'public.get_payroll_by_staff(date,date,uuid)'
  ]::regprocedure[] LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position('_assert_staff_caller' IN v_def) = 0 THEN
      v_new := regexp_replace(v_def, E'\nBEGIN\n', E'\nBEGIN\n  PERFORM public._assert_staff_caller(p_staff_id);\n');
      IF v_new = v_def THEN
        RAISE EXCEPTION 'could not add the caller check to %', v_fn;
      END IF;
      EXECUTE v_new;
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', v_fn);
  END LOOP;

  v_fn := 'public.get_staff_payroll_line_items(uuid,date,date)'::regprocedure;
  v_def := pg_get_functiondef(v_fn);
  IF position('_is_staff_caller' IN v_def) = 0 THEN
    v_new := replace(v_def, 'WHERE sm.id = p_staff_id', 'WHERE sm.id = p_staff_id AND public._is_staff_caller(p_staff_id)');
    IF v_new = v_def THEN
      RAISE EXCEPTION 'could not add the caller check to %', v_fn;
    END IF;
    EXECUTE v_new;
  END IF;
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_fn);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', v_fn);
END;
$patch$;

-- Office only; the public key had no reason to call it.
REVOKE ALL ON FUNCTION public.booking_readiness(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.booking_readiness(uuid) TO authenticated, service_role;

-- Staff read their own work. These replace, in step 3, the policies that let
-- any staff account read every assignment and report. As policies and not
-- functions, the iPhone build already uploaded keeps reading the same way.
CREATE OR REPLACE FUNCTION public.current_staff_member_id()
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT sm.id FROM public.staff_members sm
  WHERE sm.user_id = auth.uid() AND sm.is_active
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.current_staff_member_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_staff_member_id() TO authenticated, service_role;

DROP POLICY IF EXISTS "Staff read own assignments" ON public.booking_staff_assignments;
CREATE POLICY "Staff read own assignments" ON public.booking_staff_assignments
  FOR SELECT TO authenticated
  USING (staff_id = (SELECT public.current_staff_member_id()));

DROP POLICY IF EXISTS "Staff read reports of own bookings" ON public.booking_cleaning_reports;
CREATE POLICY "Staff read reports of own bookings" ON public.booking_cleaning_reports
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.booking_staff_assignments a
    WHERE a.booking_id = booking_cleaning_reports.booking_id
      AND a.staff_id = (SELECT public.current_staff_member_id())
      AND a.status <> 'cancelled'
  ));

NOTIFY pgrst, 'reload schema';
