-- Extra-hours notes printed whole numbers as "5." (FM990.99 keeps the dot).
-- Same function as 20261218190000, with the trailing dot trimmed. ClickUp 1dfqjx70rt4.

CREATE OR REPLACE FUNCTION public.add_lease_extra_hours(
  p_tenant uuid,
  p_date date,
  p_hours numeric,
  p_description text,
  p_approved boolean,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_lease public.leases%ROWTYPE;
  v_month date := date_trunc('month', p_date)::date;
  v_used numeric;
  v_free numeric := 0;
  v_billed numeric;
  v_rate numeric;
  v_desc text := left(btrim(COALESCE(p_description, '')), 300);
  v_notes text := NULLIF(left(btrim(COALESCE(p_notes, '')), 1000), '');
  v_session uuid := gen_random_uuid();
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can add extra hours';
  END IF;
  IF p_tenant IS NULL OR p_date IS NULL OR p_approved IS NULL THEN
    RAISE EXCEPTION 'Tenant, date and approved are required';
  END IF;
  IF p_hours IS NULL OR p_hours <= 0 OR p_hours > 24 OR (p_hours * 4) <> trunc(p_hours * 4) THEN
    RAISE EXCEPTION 'Hours must be more than 0, at most 24, in quarter hours (0.25, 0.5, 0.75...)';
  END IF;
  IF v_desc = '' THEN RAISE EXCEPTION 'Describe the extra time (date and hours)'; END IF;

  v_lease := public._lease_for_day(p_tenant, p_date);
  IF v_lease.id IS NULL THEN RAISE EXCEPTION 'This tenant has no lease for %', p_date; END IF;
  v_rate := CASE WHEN p_approved THEN v_lease.extra_hour_rate
                 ELSE COALESCE(v_lease.extra_hour_rate_unapproved, v_lease.extra_hour_rate) END;

  -- One writer per tenant and month, so two clicks cannot both use the same free hours.
  PERFORM pg_advisory_xact_lock(hashtext('lease_extra_hours:' || p_tenant::text || ':' || v_month::text));

  SELECT COALESCE(sum(quantity), 0) INTO v_used
  FROM public.lease_charges
  WHERE tenant_id = p_tenant AND allowance
    AND charge_date >= v_month AND charge_date < (v_month + interval '1 month')::date;

  v_free := LEAST(p_hours, GREATEST(COALESCE(v_lease.included_extra_hours, 0) - v_used, 0));
  v_billed := ceil(p_hours - v_free);

  IF v_billed > 0 AND v_rate IS NULL THEN
    RAISE EXCEPTION 'Set the extra hour rate on the lease first';
  END IF;

  IF v_free > 0 THEN
    INSERT INTO public.lease_charges (tenant_id, lease_id, charge_date, charge_type, description,
                                      quantity, unit_amount, status, allowance, session_id, notes)
    VALUES (p_tenant, v_lease.id, p_date, 'extra_hours', v_desc, v_free, 0, 'waived', true, v_session,
            concat_ws(' · ', format('Free monthly hours (%s of %s used in %s)',
                                    rtrim(to_char(v_used + v_free, 'FM990.99'), '.'),
                                    rtrim(to_char(COALESCE(v_lease.included_extra_hours, 0), 'FM990.99'), '.'),
                                    to_char(v_month, 'Mon YYYY')), v_notes));
  END IF;
  IF v_billed > 0 THEN
    INSERT INTO public.lease_charges (tenant_id, lease_id, charge_date, charge_type, description,
                                      quantity, unit_amount, session_id, notes)
    VALUES (p_tenant, v_lease.id, p_date, 'extra_hours', v_desc, v_billed, v_rate, v_session,
            concat_ws(' · ',
              CASE WHEN p_approved THEN 'Approved in advance' ELSE 'Not approved in advance' END,
              CASE WHEN v_billed <> p_hours - v_free
                   THEN format('%s h used, billed per hour or portion', rtrim(to_char(p_hours - v_free, 'FM990.99'), '.')) END,
              v_notes));
  END IF;

  RETURN jsonb_build_object(
    'free_hours', v_free,
    'billed_hours', v_billed,
    'rate', v_rate,
    'free_left', GREATEST(COALESCE(v_lease.included_extra_hours, 0) - v_used - v_free, 0)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.add_lease_extra_hours(uuid, date, numeric, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_lease_extra_hours(uuid, date, numeric, text, boolean, text) TO authenticated;
