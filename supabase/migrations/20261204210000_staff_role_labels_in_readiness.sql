-- Staff role labels in the readiness messages (ClickUp 1dfqjx6y5nt, 2026-12-04).
--
-- The Staff tab now names the roles Production · Cleaning · Assistant ·
-- Bartender everywhere. The stored assignment_role stays "Custodial" /
-- "Bar Vendor" (payroll, the staff portal and the cleaning reminders key on
-- it), so the "Waiting for staff to accept: Name (Role)" and "Staff declined"
-- messages now print the label from public._staff_role_key instead of the
-- stored value: "Marielysa Castellano (Cleaning)", not "(Custodial)".
--
-- Text only. The rule itself (which assignments count, pending/declined/
-- missing, legacy vs roles) is the live definition, unchanged.

CREATE OR REPLACE FUNCTION public.evaluate_booking_readiness(p_booking_id uuid, p_checklist text, p_origin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_unmet jsonb := '[]'::jsonb;
  v_total int := 0;
  v_accepted int := 0;
  v_pending text[];
  v_rejected text[];
  v_roles text[];
  v_no_staff boolean;
  v_mode text;
  v_missing text[];
BEGIN
  IF COALESCE(p_checklist, 'false') <> 'true' THEN
    v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
      'code', 'checklist_incomplete',
      'message', 'Confirmation checklist is not complete'
    ));
  END IF;

  SELECT COALESCE(b.required_staff_roles, '{}'::text[]), COALESCE(b.no_staff_needed, false)
    INTO v_roles, v_no_staff
    FROM public.bookings b
   WHERE b.id = p_booking_id;
  v_roles := COALESCE(v_roles, '{}'::text[]);
  v_no_staff := COALESCE(v_no_staff, false);
  v_mode := CASE WHEN v_no_staff THEN 'none'
                 WHEN cardinality(v_roles) > 0 THEN 'roles'
                 ELSE 'legacy' END;

  SELECT
    count(*),
    count(*) FILTER (WHERE a.response_status = 'accepted'),
    array_agg(COALESCE(s.full_name, 'Unknown staff') || ' (' || initcap(public._staff_role_key(a.assignment_role, a.assignment_type)) || ')' ORDER BY a.created_at)
      FILTER (WHERE COALESCE(a.response_status, 'pending') = 'pending'),
    array_agg(COALESCE(s.full_name, 'Unknown staff') || ' (' || initcap(public._staff_role_key(a.assignment_role, a.assignment_type)) || ')' ORDER BY a.created_at)
      FILTER (WHERE a.response_status = 'rejected')
  INTO v_total, v_accepted, v_pending, v_rejected
  FROM public.booking_staff_assignments a
  LEFT JOIN public.staff_members s ON s.id = a.staff_id
  WHERE a.booking_id = p_booking_id
    AND a.status <> 'cancelled'
    AND COALESCE(a.assignment_type, '') <> 'bar_service';

  IF v_mode = 'legacy' THEN
    IF v_total = 0 THEN
      v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
        'code', 'no_staff',
        'message', 'No staff assigned'
      ));
    END IF;

    IF v_pending IS NOT NULL THEN
      v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
        'code', 'staff_pending',
        'message', 'Waiting for staff to accept: ' || array_to_string(v_pending, ', '),
        'staff', to_jsonb(v_pending)
      ));
    END IF;

    IF v_rejected IS NOT NULL THEN
      v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
        'code', 'staff_rejected',
        'message', 'Staff declined, remove or replace: ' || array_to_string(v_rejected, ', '),
        'staff', to_jsonb(v_rejected)
      ));
    END IF;

  ELSIF v_mode = 'roles' THEN
    WITH a AS (
      SELECT public._staff_role_key(x.assignment_role, x.assignment_type) AS role_key,
             COALESCE(x.response_status, 'pending') AS resp,
             COALESCE(s.full_name, 'Unknown staff') || ' (' || initcap(public._staff_role_key(x.assignment_role, x.assignment_type)) || ')' AS label,
             x.created_at
        FROM public.booking_staff_assignments x
        LEFT JOIN public.staff_members s ON s.id = x.staff_id
       WHERE x.booking_id = p_booking_id
         AND x.status <> 'cancelled'
    ), open_roles AS (
      SELECT r.role_key, r.ord
        FROM unnest(v_roles) WITH ORDINALITY AS r(role_key, ord)
       WHERE NOT EXISTS (SELECT 1 FROM a WHERE a.role_key = r.role_key AND a.resp = 'accepted')
    )
    SELECT
      (SELECT array_agg(a.label ORDER BY a.created_at) FROM a JOIN open_roles o USING (role_key) WHERE a.resp = 'pending'),
      (SELECT array_agg(a.label ORDER BY a.created_at) FROM a JOIN open_roles o USING (role_key) WHERE a.resp = 'rejected'),
      (SELECT array_agg(o.role_key ORDER BY o.ord) FROM open_roles o
        WHERE NOT EXISTS (SELECT 1 FROM a WHERE a.role_key = o.role_key AND a.resp = 'pending'))
    INTO v_pending, v_rejected, v_missing;

    IF v_missing IS NOT NULL THEN
      v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
        'code', 'no_staff',
        'message', 'Assign and confirm staff for: ' ||
                   (SELECT string_agg(initcap(m), ', ') FROM unnest(v_missing) m),
        'roles', to_jsonb(v_missing)
      ));
    END IF;

    IF v_pending IS NOT NULL THEN
      v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
        'code', 'staff_pending',
        'message', 'Waiting for staff to accept: ' || array_to_string(v_pending, ', '),
        'staff', to_jsonb(v_pending)
      ));
    END IF;

    IF v_rejected IS NOT NULL THEN
      v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
        'code', 'staff_rejected',
        'message', 'Staff declined, remove or replace: ' || array_to_string(v_rejected, ', '),
        'staff', to_jsonb(v_rejected)
      ));
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ready', jsonb_array_length(v_unmet) = 0,
    'staff_exempt', false,
    'staff_total', v_total,
    'staff_accepted', v_accepted,
    'staffing_mode', v_mode,
    'required_roles', to_jsonb(v_roles),
    'no_staff_needed', v_no_staff,
    'unmet', v_unmet
  );
END;
$function$;
