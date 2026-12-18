-- Reschedule onto a day that a lessee gave up.
--
-- A lessee's regular hours are availability_blocks rows with no booking_id.
-- Cancelling that night in Google Calendar never reaches this table, so the
-- reschedule kept answering "blocked" (OEV-27B9J9 to 2026-12-31).
--
-- reschedule_booking_releasing_lease frees exactly the lease blocks the admin
-- ticked and moves the booking in ONE transaction: if the booking cannot move,
-- the lessee keeps the hours. What was freed is saved as an approved "closed"
-- hours request, so Leases shows it and its Cancel button can put it back.
-- reschedule_booking itself is unchanged. Idempotent.

CREATE OR REPLACE FUNCTION public.reschedule_booking_releasing_lease(
  p_booking_id uuid,
  p_new_date date,
  p_new_start_time text,
  p_new_end_time text,
  p_reason text,
  p_actor_id uuid,
  p_release_block_ids uuid[]
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_ids uuid[];
  v_result jsonb;
  v_tenant uuid;
  v_snapshot jsonb;
  v_released jsonb := '[]'::jsonb;
  v_request uuid;
  v_ref text;
BEGIN
  SELECT array_agg(DISTINCT x) INTO v_ids FROM unnest(p_release_block_ids) x WHERE x IS NOT NULL;
  IF v_ids IS NULL THEN
    RETURN public.reschedule_booking(p_booking_id, p_new_date, p_new_start_time, p_new_end_time, p_reason, p_actor_id);
  END IF;

  -- Same lock order as decide_lease_hours_request: tenant, then days.
  FOR v_tenant IN
    SELECT DISTINCT ab.lease_tenant_id FROM public.availability_blocks ab
     WHERE ab.id = ANY (v_ids) AND ab.lease_tenant_id IS NOT NULL ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('lease_social_tenant:' || v_tenant::text));
  END LOOP;
  PERFORM pg_advisory_xact_lock(hashtext('lease_social:' || p_new_date::text));
  PERFORM pg_advisory_xact_lock(hashtext('lease_social:' || (p_new_date + 1)::text));

  -- Only a lessee's regular hours on the new date. Approved socials and extra
  -- hours are undone in Leases; manual holds are removed on the calendar.
  IF (SELECT count(*) FROM public.availability_blocks ab
       WHERE ab.id = ANY (v_ids)
         AND ab.lease_tenant_id IS NOT NULL
         AND ab.booking_id IS NULL
         AND ab.lease_social_request_id IS NULL
         AND ab.lease_hours_request_id IS NULL
         AND ab.start_date = p_new_date
         AND ab.end_date = p_new_date) <> cardinality(v_ids) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'lease_blocks_changed',
      'message', 'The lease hours on that date changed. Close this window and try again.'
    );
  END IF;

  -- A night that runs past midnight is two rows: its early hours go with it.
  SELECT array_agg(DISTINCT x.id) INTO v_ids FROM (
    SELECT unnest(v_ids) AS id
    UNION
    SELECT t.id FROM public.availability_blocks e
      JOIN public.availability_blocks t
        ON t.lease_tenant_id = e.lease_tenant_id
       AND t.start_date = e.start_date + 1 AND t.end_date = t.start_date
       AND t.start_time = '00:00'::time AND t.end_time <= '06:00'::time
       AND t.booking_id IS NULL
       AND t.lease_social_request_id IS NULL AND t.lease_hours_request_id IS NULL
     WHERE e.id = ANY (v_ids) AND e.end_time >= '23:59'::time
  ) x;

  SELECT COALESCE(b.reservation_number, b.id::text) INTO v_ref FROM public.bookings b WHERE b.id = p_booking_id;

  BEGIN
    FOR v_tenant IN
      SELECT DISTINCT ab.lease_tenant_id FROM public.availability_blocks ab WHERE ab.id = ANY (v_ids) ORDER BY 1
    LOOP
      SELECT jsonb_agg(to_jsonb(ab) ORDER BY ab.start_date, ab.start_time)
        INTO v_snapshot
        FROM public.availability_blocks ab
       WHERE ab.id = ANY (v_ids) AND ab.lease_tenant_id = v_tenant;

      DELETE FROM public.availability_blocks WHERE id = ANY (v_ids) AND lease_tenant_id = v_tenant;

      -- start_date is the day the booking moved to; a next-day tail is in released_blocks.
      INSERT INTO public.lease_hours_requests
        (tenant_id, kind, start_date, end_date, reason, contact_name, status, released_blocks, decided_at, decided_by)
      VALUES
        (v_tenant, 'closed', p_new_date, p_new_date,
         format('Freed by the office to reschedule booking %s.', v_ref),
         'OEV office', 'approved', v_snapshot, now(), p_actor_id)
      RETURNING id INTO v_request;

      v_released := v_released || jsonb_build_array(jsonb_build_object(
        'lease_hours_request_id', v_request, 'tenant_id', v_tenant, 'blocks', v_snapshot));
    END LOOP;

    v_result := public.reschedule_booking(p_booking_id, p_new_date, p_new_start_time, p_new_end_time, p_reason, p_actor_id);
    IF NOT COALESCE((v_result->>'ok')::boolean, false) THEN
      -- Undo the release; v_result keeps its value after the rollback.
      RAISE EXCEPTION 'reschedule refused' USING ERRCODE = 'OEV01';
    END IF;

    INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
    VALUES (p_booking_id, 'lease_hours_released', 'admin',
            jsonb_build_object('date', p_new_date, 'actor_id', p_actor_id, 'released', v_released));
  EXCEPTION WHEN SQLSTATE 'OEV01' THEN
    RETURN v_result;
  END;

  RETURN v_result || jsonb_build_object('lease_released', jsonb_array_length(v_released));
END;
$$;

REVOKE ALL ON FUNCTION public.reschedule_booking_releasing_lease(uuid, date, text, text, text, uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reschedule_booking_releasing_lease(uuid, date, text, text, text, uuid, uuid[]) TO service_role;
