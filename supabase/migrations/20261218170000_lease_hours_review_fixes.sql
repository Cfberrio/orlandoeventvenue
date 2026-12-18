-- Review fixes for 20261218160000 (ClickUp 1dfqjx70y2r). Idempotent.
--   * A 00:00 block that ends by 6:00 AM is always the tail of the night
--     before, even if that night's evening block is missing, so closing a day
--     never takes another night's early hours.
--   * Approving "closed" or "different hours" when the lessee no longer has
--     regular hours on those days is refused instead of approved with nothing
--     freed.
--   * Cancel re-inserts the saved blocks with an explicit column list and skips
--     any that already exist.

CREATE OR REPLACE FUNCTION public._lease_regular_blocks(p_tenant uuid, p_from date, p_to date)
RETURNS SETOF public.availability_blocks
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH own AS (
    SELECT ab.* FROM public.availability_blocks ab
     WHERE ab.lease_tenant_id = p_tenant
       AND ab.lease_social_request_id IS NULL
       AND ab.lease_hours_request_id IS NULL
       AND ab.booking_id IS NULL
       AND ab.start_date = ab.end_date
       AND ab.start_date BETWEEN p_from - 1 AND p_to + 1
  ), starts AS (
    SELECT o.* FROM own o
     WHERE o.start_date BETWEEN p_from AND p_to
       AND NOT (o.start_time IS NOT DISTINCT FROM '00:00'::time
                AND (o.end_time <= '06:00'::time
                     OR EXISTS (SELECT 1 FROM own p WHERE p.start_date = o.start_date - 1 AND p.end_time >= '23:59'::time)))
  )
  SELECT * FROM starts
  UNION
  SELECT c.* FROM own c
    JOIN starts s ON c.start_date = s.start_date + 1
                 AND c.start_time = '00:00'::time
                 AND s.end_time >= '23:59'::time;
$$;

CREATE OR REPLACE FUNCTION public._lease_regular_hours(p_tenant uuid, p_from date, p_to date)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH b AS (SELECT * FROM public._lease_regular_blocks(p_tenant, p_from, p_to))
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'date', s.start_date,
           'start', to_char(s.start_time, 'HH24:MI'),
           'end', to_char(COALESCE(c.end_time, s.end_time), 'HH24:MI'),
           'all_day', s.start_time IS NULL OR s.block_type = 'daily'
         ) ORDER BY s.start_date, s.start_time), '[]'::jsonb)
    FROM b s
    LEFT JOIN b c ON c.start_date = s.start_date + 1 AND c.start_time = '00:00'::time AND s.end_time >= '23:59'::time
   WHERE s.start_date BETWEEN p_from AND p_to
     AND NOT (s.start_time IS NOT DISTINCT FROM '00:00'::time
              AND (s.end_time <= '06:00'::time
                   OR EXISTS (SELECT 1 FROM b p WHERE p.start_date = s.start_date - 1 AND p.end_time >= '23:59'::time)));
$$;

CREATE OR REPLACE FUNCTION public.decide_lease_hours_request(p_id uuid, p_decision text, p_note text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_r public.lease_hours_requests%ROWTYPE;
  v_name text;
  v_label text;
  v_snapshot jsonb := '[]'::jsonb;
  v_conflict jsonb;
  v_block public.availability_blocks%ROWTYPE;
  v_day date;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can decide an hours request';
  END IF;
  IF p_decision NOT IN ('approved', 'declined', 'cancelled') THEN
    RAISE EXCEPTION 'Unknown decision %', p_decision;
  END IF;
  SELECT * INTO v_r FROM public.lease_hours_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hours request not found'; END IF;

  IF p_decision IN ('approved', 'declined') AND v_r.status <> 'pending' THEN
    RAISE EXCEPTION 'Only a pending request can be %, this one is %', p_decision, v_r.status;
  END IF;
  IF p_decision = 'cancelled' AND v_r.status <> 'approved' THEN
    RAISE EXCEPTION 'Only an approved request can be cancelled, this one is %', v_r.status;
  END IF;

  -- Same day locks as the social approvals, for every day this can touch.
  PERFORM pg_advisory_xact_lock(hashtext('lease_social_tenant:' || v_r.tenant_id::text));
  FOR v_day IN SELECT generate_series(v_r.start_date, v_r.end_date + 1, interval '1 day')::date LOOP
    PERFORM pg_advisory_xact_lock(hashtext('lease_social:' || v_day::text));
  END LOOP;

  SELECT COALESCE(t.dba, t.legal_name) INTO v_name FROM public.lease_tenants t WHERE t.id = v_r.tenant_id;

  IF p_decision = 'approved' THEN
    IF v_r.kind IN ('closed', 'change') THEN
      SELECT COALESCE(jsonb_agg(to_jsonb(b)), '[]'::jsonb) INTO v_snapshot
        FROM public._lease_regular_blocks(v_r.tenant_id, v_r.start_date, v_r.end_date) b;
      IF jsonb_array_length(v_snapshot) = 0 THEN
        RAISE EXCEPTION 'Cannot approve: % has no regular hours on the calendar for these dates any more. Decline it, or ask them to send Extra hours.', v_name;
      END IF;
      DELETE FROM public.availability_blocks
       WHERE id IN (SELECT (e->>'id')::uuid FROM jsonb_array_elements(v_snapshot) e);
    END IF;

    IF v_r.kind IN ('change', 'extra') THEN
      v_conflict := public._lease_span_conflict(v_r.tenant_id, v_r.start_date, v_r.start_time, v_r.end_time, NULL);
      IF v_conflict IS NOT NULL THEN
        RAISE EXCEPTION 'Cannot approve: on % those hours are %. Move that first or decline this request.',
          to_char((v_conflict->>'date')::date, 'FMDay, FMMonth FMDD'),
          CASE v_conflict->>'code' WHEN 'booked' THEN 'already booked'
                                   WHEN 'taken' THEN 'already blocked'
                                   ELSE 'a venue closure (blackout)' END;
      END IF;
      -- availability_blocks is readable by the public site: no reason text here.
      v_label := format('Lease: %s (%s hours, approved)', v_name, CASE WHEN v_r.kind = 'change' THEN 'changed' ELSE 'extra' END);
      INSERT INTO public.availability_blocks (source, block_type, start_date, end_date, start_time, end_time, notes,
                                              lease_tenant_id, lease_hours_request_id)
      VALUES ('system', 'hourly', v_r.start_date, v_r.start_date, v_r.start_time,
              CASE WHEN v_r.ends_next_day THEN '23:59'::time ELSE v_r.end_time END, v_label, v_r.tenant_id, v_r.id);
      IF v_r.ends_next_day AND v_r.end_time > '00:00'::time THEN
        INSERT INTO public.availability_blocks (source, block_type, start_date, end_date, start_time, end_time, notes,
                                                lease_tenant_id, lease_hours_request_id)
        VALUES ('system', 'hourly', v_r.start_date + 1, v_r.start_date + 1, '00:00'::time, v_r.end_time,
                v_label, v_r.tenant_id, v_r.id);
      END IF;
    END IF;

    UPDATE public.lease_hours_requests SET released_blocks = v_snapshot WHERE id = v_r.id;

  ELSIF p_decision = 'cancelled' THEN
    DELETE FROM public.availability_blocks WHERE lease_hours_request_id = v_r.id;
    -- Put the regular hours back, unless someone booked them after they were freed.
    -- Known gap, same as social approval: website checkout does not take these
    -- locks, so a booking committing in the same instant could still pass.
    FOR v_block IN SELECT * FROM jsonb_populate_recordset(NULL::public.availability_blocks, v_r.released_blocks) LOOP
      IF v_block.start_time IS NULL OR v_block.block_type = 'daily' THEN
        v_conflict := public._lease_span_conflict(v_r.tenant_id, v_block.start_date, '00:00'::time, '00:00'::time, NULL);
      ELSE
        v_conflict := CASE WHEN public._lease_day_conflict_kind(v_r.tenant_id, v_block.start_date, v_block.start_time,
                                                                 v_block.end_time, NULL) IS NOT NULL
                           THEN jsonb_build_object('date', v_block.start_date) END;
      END IF;
      IF v_conflict IS NOT NULL THEN
        RAISE EXCEPTION 'Cannot cancel: the freed hours on % were booked or blocked since. Move that first, or leave this approved.',
          to_char(v_block.start_date, 'FMDay, FMMonth FMDD');
      END IF;
      INSERT INTO public.availability_blocks (id, source, booking_id, block_type, start_date, end_date, start_time,
                                              end_time, notes, created_at, lease_tenant_id)
      VALUES (v_block.id, COALESCE(v_block.source, 'internal_admin'), v_block.booking_id, v_block.block_type,
              v_block.start_date, v_block.end_date, v_block.start_time, v_block.end_time, v_block.notes,
              COALESCE(v_block.created_at, now()), v_block.lease_tenant_id)
      ON CONFLICT (id) DO NOTHING;
    END LOOP;
  END IF;

  UPDATE public.lease_hours_requests
     SET status = p_decision, decided_at = now(), decided_by = auth.uid(),
         decision_note = NULLIF(left(btrim(COALESCE(p_note, '')), 500), ''),
         decision_email_sent_at = NULL
   WHERE id = v_r.id;
  RETURN p_decision;
END;
$$;

REVOKE ALL ON FUNCTION public._lease_regular_blocks(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lease_regular_hours(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.decide_lease_hours_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_lease_hours_request(uuid, text, text) TO authenticated;
