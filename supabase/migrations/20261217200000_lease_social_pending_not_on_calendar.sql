-- ClickUp 1dfqjx70rt4 (Luis, 2026-12-17, second comment): a social request
-- works like an external booking. Submitting it is only a request: it is not
-- on any calendar (admin, staff, public availability) and blocks nothing.
-- Only when Luis approves does it get availability blocks; decline or cancel
-- removes them. The rules from 20261217150000 stay as they are.
--
-- Changes:
--   * lease_social_request(submit) stores the request only, no blocks;
--   * check/submit also refuse a time that overlaps another live request of the
--     same tenant (pending requests are not on the calendar, so the calendar
--     check alone would let them stack);
--   * decide_lease_social_request(approved) re-checks the calendar and creates
--     the blocks; declined/cancelled delete them;
--   * decision_email_sent_at lets the decision email go out exactly once;
--   * any block an older pending request still holds is removed.
-- Idempotent.

ALTER TABLE public.lease_social_requests
  ADD COLUMN IF NOT EXISTS decision_email_sent_at timestamptz;

-- Pending requests made before this change held hours. They no longer do.
DELETE FROM public.availability_blocks ab
 USING public.lease_social_requests r
 WHERE ab.lease_social_request_id = r.id
   AND r.status = 'pending';

-- Overlap with the tenant's own pending or approved requests -------------------
CREATE OR REPLACE FUNCTION public._lease_social_own_overlap(
  p_tenant uuid, p_date date, p_start time, p_end time, p_ignore_request uuid DEFAULT NULL
) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT format('You already have a request for %s at that time (%s). Pick another time or date.',
                to_char(r.event_date, 'FMDay, FMMonth FMDD'), r.event_name)
    FROM public.lease_social_requests r
   WHERE r.tenant_id = p_tenant
     AND r.status IN ('pending', 'approved')
     AND (p_ignore_request IS NULL OR r.id <> p_ignore_request)
     AND tsrange(r.event_date + r.start_time,
                 r.event_date + r.end_time + CASE WHEN r.ends_next_day THEN interval '1 day' ELSE interval '0' END)
      && tsrange(p_date + p_start,
                 p_date + p_end + CASE WHEN p_end <= p_start THEN interval '1 day' ELSE interval '0' END)
   ORDER BY r.event_date, r.start_time
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._lease_social_own_overlap(uuid, date, time, time, uuid) FROM PUBLIC, anon, authenticated;

-- Tenant entry point: submit = request only ---------------------------------------
CREATE OR REPLACE FUNCTION public.lease_social_request(
  p_token_hash text,
  p_action text,
  p_date date DEFAULT NULL,
  p_start time DEFAULT NULL,
  p_end time DEFAULT NULL,
  p_event_name text DEFAULT NULL,
  p_guests integer DEFAULT NULL,
  p_contact_name text DEFAULT NULL,
  p_contact_phone text DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_link public.lease_social_links%ROWTYPE;
  v_tenant public.lease_tenants%ROWTYPE;
  v_lease_id uuid;
  v_reason text;
  v_id uuid;
  v_requests jsonb;
BEGIN
  SELECT * INTO v_link FROM public.lease_social_links
   WHERE token_hash = p_token_hash AND active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'state', 'invalid_link');
  END IF;
  SELECT * INTO v_tenant FROM public.lease_tenants WHERE id = v_link.tenant_id;
  IF NOT FOUND OR v_tenant.status = 'former' THEN
    RETURN jsonb_build_object('ok', false, 'state', 'invalid_link');
  END IF;

  IF p_action = 'info' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', r.id, 'event_date', r.event_date, 'start_time', to_char(r.start_time, 'HH24:MI'),
             'end_time', to_char(r.end_time, 'HH24:MI'), 'ends_next_day', r.ends_next_day,
             'event_name', r.event_name, 'status', r.status) ORDER BY r.event_date, r.start_time), '[]'::jsonb)
      INTO v_requests
      FROM public.lease_social_requests r
     WHERE r.tenant_id = v_tenant.id
       AND r.event_date >= (now() AT TIME ZONE 'America/New_York')::date;
    RETURN jsonb_build_object('ok', true, 'state', 'info',
      'tenant_name', COALESCE(v_tenant.dba, v_tenant.legal_name),
      'earliest_date', public._lease_social_earliest_date(),
      'requests', v_requests);
  END IF;

  IF p_action NOT IN ('check', 'submit') THEN
    RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
  END IF;

  -- One tenant's submits are serialized so two cannot both pass the overlap check.
  PERFORM pg_advisory_xact_lock(hashtext('lease_social_tenant:' || v_tenant.id::text));

  v_reason := public._lease_social_rule_check(v_tenant.id, p_date, p_start, p_end);
  IF v_reason IS NULL THEN
    v_reason := public._lease_social_own_overlap(v_tenant.id, p_date, p_start, p_end);
  END IF;
  IF v_reason IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'state', 'refused', 'reason', v_reason,
                              'earliest_date', public._lease_social_earliest_date());
  END IF;
  IF p_action = 'check' THEN
    RETURN jsonb_build_object('ok', true, 'state', 'available');
  END IF;

  IF p_event_name IS NULL OR length(btrim(p_event_name)) = 0
     OR p_contact_name IS NULL OR length(btrim(p_contact_name)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'state', 'refused', 'reason', 'Please add the event name and a contact name.');
  END IF;

  SELECT l.id INTO v_lease_id FROM public.leases l
   WHERE l.tenant_id = v_tenant.id AND l.status <> 'ended'
   ORDER BY l.term_start DESC NULLS LAST, l.created_at DESC LIMIT 1;

  -- A request only. No availability block until Luis approves it.
  INSERT INTO public.lease_social_requests (
    tenant_id, lease_id, link_id, event_date, start_time, end_time, ends_next_day,
    event_name, expected_guests, contact_name, contact_phone, notes)
  VALUES (
    v_tenant.id, v_lease_id, v_link.id, p_date, p_start, p_end, p_end <= p_start,
    left(btrim(p_event_name), 120), p_guests, left(btrim(p_contact_name), 120),
    NULLIF(left(btrim(COALESCE(p_contact_phone, '')), 40), ''),
    NULLIF(left(btrim(COALESCE(p_notes, '')), 1000), ''))
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'state', 'submitted', 'request_id', v_id,
                            'tenant_id', v_tenant.id,
                            'tenant_name', COALESCE(v_tenant.dba, v_tenant.legal_name));
END;
$$;
REVOKE ALL ON FUNCTION public.lease_social_request(text, text, date, time, time, text, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lease_social_request(text, text, date, time, time, text, integer, text, text, text) TO service_role;

-- Luis decides: approve puts it on the calendar ------------------------------------
CREATE OR REPLACE FUNCTION public.decide_lease_social_request(p_id uuid, p_decision text, p_note text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_r public.lease_social_requests%ROWTYPE;
  v_reason text;
  v_label constant text := 'Social APPROVED: D&R / lease tenant';
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can decide a social request';
  END IF;
  IF p_decision NOT IN ('approved', 'declined', 'cancelled') THEN
    RAISE EXCEPTION 'Unknown decision %', p_decision;
  END IF;
  SELECT * INTO v_r FROM public.lease_social_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Social request not found'; END IF;

  IF p_decision IN ('approved', 'declined') AND v_r.status <> 'pending' THEN
    RAISE EXCEPTION 'Only a pending request can be %, this one is %', p_decision, v_r.status;
  END IF;
  IF p_decision = 'cancelled' AND v_r.status <> 'approved' THEN
    RAISE EXCEPTION 'Only an approved social can be cancelled, this one is %', v_r.status;
  END IF;

  IF p_decision = 'approved' THEN
    -- Same day locks as before, plus the calendar check: the hours were never held.
    -- Known gap: website checkout does not take this lock, so a booking that commits
    -- in the same milliseconds could still pass. Accepted: approval is a manual click.
    PERFORM pg_advisory_xact_lock(hashtext('lease_social:' || v_r.event_date::text));
    PERFORM pg_advisory_xact_lock(hashtext('lease_social:' || (v_r.event_date + 1)::text));
    v_reason := public._lease_social_day_conflict(v_r.tenant_id, v_r.event_date, v_r.start_time,
                  CASE WHEN v_r.ends_next_day THEN NULL ELSE v_r.end_time END, v_r.id);
    IF v_reason IS NULL AND v_r.ends_next_day AND v_r.end_time > '00:00'::time THEN
      v_reason := public._lease_social_day_conflict(v_r.tenant_id, v_r.event_date + 1, '00:00'::time, v_r.end_time, v_r.id);
    END IF;
    IF v_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot approve: %', v_reason;
    END IF;

    DELETE FROM public.availability_blocks WHERE lease_social_request_id = v_r.id;
    -- availability_blocks is readable by the public site: no event name here.
    INSERT INTO public.availability_blocks (source, block_type, start_date, end_date, start_time, end_time, notes,
                                            lease_tenant_id, lease_social_request_id)
    VALUES ('system', 'hourly', v_r.event_date, v_r.event_date, v_r.start_time,
            CASE WHEN v_r.ends_next_day THEN '23:59'::time ELSE v_r.end_time END, v_label, v_r.tenant_id, v_r.id);
    IF v_r.ends_next_day AND v_r.end_time > '00:00'::time THEN
      INSERT INTO public.availability_blocks (source, block_type, start_date, end_date, start_time, end_time, notes,
                                              lease_tenant_id, lease_social_request_id)
      VALUES ('system', 'hourly', v_r.event_date + 1, v_r.event_date + 1, '00:00'::time, v_r.end_time,
              v_label, v_r.tenant_id, v_r.id);
    END IF;
  ELSE
    DELETE FROM public.availability_blocks WHERE lease_social_request_id = v_r.id;
  END IF;

  UPDATE public.lease_social_requests
     SET status = p_decision, decided_at = now(), decided_by = auth.uid(),
         decision_note = NULLIF(left(btrim(COALESCE(p_note, '')), 500), ''),
         decision_email_sent_at = NULL
   WHERE id = v_r.id;
  RETURN p_decision;
END;
$$;
REVOKE ALL ON FUNCTION public.decide_lease_social_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_lease_social_request(uuid, text, text) TO authenticated;
