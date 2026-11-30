-- Guest Report window (ClickUp 86e40ach2, Luis 2026-11-30).
--
-- Bug: guests could not submit the Guest Report. Since 20260921150000 the
-- /accesscode page closes the instant the reservation ends, and the report
-- form lives inside that page. The form asks for a photo of the entrance
-- locked "after leaving", so most guests reach it after the end and find the
-- page closed. Result: 0 guest reports from the 7 website bookings held
-- between 2026-09-21 and 2026-11-29 (before that date reports did arrive).
-- get_guest_report_window (20261119150000) was the server half of the fix,
-- but the page never called it.
--
-- Rule decided by Luis:
--   * Report window = from 1 hour before the reservation ends to 6 hours
--     after it ends. Guests reach it with their reservation number.
--   * The door code keeps its own window (1h before start until the end).
--     After the end the page shows the report only, never the code.
--   * Submitting the report inside the window closes the booking
--     (in_progress -> post_event) once the reservation has ended.
--     "Post Event = closed" (Luis, 2026-11-30).
--
-- The window is enforced on the server (submit_guest_report), not only in
-- the page.

-- ---------------------------------------------------------------------------
-- 1. get_guest_report_window: new return shape (opens_at, open_until, is_open).
--    The return type changes, so DROP + CREATE. Nothing else depends on it.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_guest_report_window(text, text);

CREATE FUNCTION public.get_guest_report_window(p_reservation_number text DEFAULT NULL::text, p_email text DEFAULT NULL::text)
 RETURNS TABLE(booking_id uuid, reservation_number text, full_name text, email text, phone text,
               event_date date, start_time time without time zone, end_time time without time zone,
               event_type text, event_ended_at timestamptz, report_opens_at timestamptz,
               report_open_until timestamptz, report_is_open boolean, report_submitted boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_res text := nullif(trim(p_reservation_number), '');
  v_email text := nullif(lower(trim(p_email)), '');
  v_res_norm text;
  v_b record;
  v_end timestamptz;
BEGIN
  IF v_res IS NULL AND v_email IS NULL THEN
    RAISE EXCEPTION 'reservation_number_or_email_required' USING ERRCODE = '22023';
  END IF;
  v_res_norm := public.normalize_reservation_number(v_res);

  SELECT b.id, b.reservation_number, b.full_name, b.email, b.phone, b.event_date, b.start_time,
         b.end_time, b.event_type, b.status, b.lifecycle_status
    INTO v_b
    FROM public.bookings b
   WHERE (v_res IS NULL OR upper(trim(b.reservation_number)) = upper(v_res)
          OR (v_res_norm <> '' AND public.normalize_reservation_number(b.reservation_number) = v_res_norm))
     AND (v_email IS NULL OR lower(trim(b.email)) = v_email)
     AND b.reservation_number IS NOT NULL
   ORDER BY (upper(trim(b.reservation_number)) = upper(COALESCE(v_res, ''))) DESC, b.event_date DESC
   LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'reservation_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_b.status IN ('cancelled', 'declined') OR v_b.lifecycle_status = 'cancelled' THEN
    RAISE EXCEPTION 'reservation_inactive' USING ERRCODE = 'P0001';
  END IF;

  v_end := public._booking_event_end_at(v_b.id);
  IF now() > v_end + interval '6 hours' THEN
    RAISE EXCEPTION 'report_window_closed' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY
  SELECT v_b.id, v_b.reservation_number, v_b.full_name, v_b.email, v_b.phone, v_b.event_date,
         v_b.start_time, v_b.end_time, v_b.event_type, v_end,
         v_end - interval '1 hour',
         v_end + interval '6 hours',
         now() >= v_end - interval '1 hour',
         EXISTS (SELECT 1 FROM public.guest_report_submissions g WHERE g.booking_id = v_b.id)
         OR EXISTS (SELECT 1 FROM public.booking_host_reports h WHERE h.booking_id = v_b.id);
END;
$function$;

REVOKE ALL ON FUNCTION public.get_guest_report_window(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_guest_report_window(text, text) TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. submit_guest_report: enforce the window; close the booking once ended.
--    Same body as prod (20261112120000 + lifecycle writer flag from
--    20261117170000) except the window check and the transition condition.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_guest_report(p_booking_id uuid, p_reservation_number text, p_report jsonb, p_review jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_booking RECORD;
  v_issue text := NULLIF(btrim(COALESCE(p_report ->> 'issue_description', '')), '');
  v_has_issue boolean := COALESCE((p_report ->> 'has_issue')::boolean, false);
  v_rating int;
  v_event_end timestamptz;
  v_transitioned boolean := false;
  v_duplicate boolean := false;
  v_report_id uuid;
  v_marker public.guest_report_submissions%ROWTYPE;
BEGIN
  IF p_booking_id IS NULL OR p_reservation_number IS NULL OR p_report IS NULL THEN
    RAISE EXCEPTION 'booking, reservation number and report are required' USING ERRCODE = '22023';
  END IF;

  SELECT id, reservation_number, event_date, start_time, end_time, event_type, status, lifecycle_status
  INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
    AND reservation_number = upper(btrim(p_reservation_number))
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_marker FROM public.guest_report_submissions WHERE booking_id = p_booking_id;
  v_duplicate := FOUND;

  v_event_end := public._booking_event_end_at(p_booking_id);

  -- A repeat submit (double tap, retry) returns the stored result even
  -- outside the window; a first submit must be inside it.
  IF NOT v_duplicate THEN
    IF v_booking.status IN ('cancelled'::booking_status, 'declined'::booking_status)
       OR v_booking.lifecycle_status = 'cancelled' THEN
      RAISE EXCEPTION 'reservation_inactive' USING ERRCODE = 'P0001';
    END IF;
    IF now() < v_event_end - interval '1 hour' THEN
      RAISE EXCEPTION 'report_window_not_open' USING ERRCODE = 'P0001';
    END IF;
    IF now() > v_event_end + interval '6 hours' THEN
      RAISE EXCEPTION 'report_window_closed' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  UPDATE public.bookings
  SET host_report_step = 'completed', updated_at = now()
  WHERE id = p_booking_id
    AND host_report_step IS DISTINCT FROM 'completed';

  UPDATE public.scheduled_jobs
  SET status = 'cancelled',
      last_error = 'host_report_completed_before_job_run',
      updated_at = now()
  WHERE booking_id = p_booking_id
    AND job_type IN ('host_report_pre_start', 'host_report_during', 'host_report_post')
    AND status = 'pending';

  IF NOT v_duplicate THEN
  INSERT INTO public.booking_host_reports (
    booking_id, guest_name, guest_email, guest_phone,
    guest_confirm_area_clean, guest_confirm_trash_bagged,
    guest_confirm_bathrooms_ok, guest_confirm_door_closed,
    notes, issue_description, has_issue, status, submitted_at
  ) VALUES (
    p_booking_id,
    p_report ->> 'guest_name',
    p_report ->> 'guest_email',
    p_report ->> 'guest_phone',
    COALESCE((p_report ->> 'guest_confirm_area_clean')::boolean, false),
    COALESCE((p_report ->> 'guest_confirm_trash_bagged')::boolean, false),
    COALESCE((p_report ->> 'guest_confirm_bathrooms_ok')::boolean, false),
    COALESCE((p_report ->> 'guest_confirm_door_closed')::boolean, false),
    v_issue,
    v_issue,
    v_has_issue AND v_issue IS NOT NULL,
    'submitted',
    now()
  )
  RETURNING id INTO v_report_id;

  INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
  VALUES (
    p_booking_id,
    'host_report_completed',
    'host',
    jsonb_build_object(
      'submitted_at', now(),
      'guest_name', p_report ->> 'guest_name',
      'guest_email', p_report ->> 'guest_email'
    )
  );

  IF v_has_issue AND v_issue IS NOT NULL THEN
    INSERT INTO public.maintenance_tickets (
      booking_id, title, description, issue_type, reported_by_role, priority, status
    ) VALUES (
      p_booking_id,
      'Guest issue reported: reservation ' || v_booking.reservation_number,
      v_issue,
      'guest_report',
      'host',
      'medium',
      'open'
    );
  END IF;

  v_rating := NULLIF(p_review ->> 'rating', '')::int;
  IF v_rating BETWEEN 1 AND 5 THEN
    INSERT INTO public.booking_reviews (booking_id, rating, comment, reviewer_name, source)
    VALUES (
      p_booking_id,
      v_rating,
      NULLIF(btrim(COALESCE(p_review ->> 'comment', '')), ''),
      p_report ->> 'guest_name',
      'guest_report'
    );
  END IF;

  INSERT INTO public.guest_report_submissions (booking_id, host_report_id, review_rating, review_comment)
  VALUES (
    p_booking_id,
    v_report_id,
    CASE WHEN v_rating BETWEEN 1 AND 5 THEN v_rating END,
    CASE WHEN v_rating BETWEEN 1 AND 5 THEN NULLIF(btrim(COALESCE(p_review ->> 'comment', '')), '') END
  )
  RETURNING * INTO v_marker;
  END IF;

  -- The report closes the booking once the reservation has ended. A report
  -- sent in the last hour of the reservation leaves it In Progress; the
  -- post-event cron closes it after the end.
  PERFORM set_config('oev.lifecycle_writer', 'on', true);
  UPDATE public.bookings
  SET lifecycle_status = 'post_event', updated_at = now()
  WHERE id = p_booking_id
    AND lifecycle_status = 'in_progress'
    AND status <> 'cancelled'::booking_status
    AND v_event_end <= now();

  IF FOUND THEN
    v_transitioned := true;

    UPDATE public.scheduled_jobs
    SET status = 'cancelled',
        last_error = 'host_report_submitted_triggered_transition',
        updated_at = now()
    WHERE booking_id = p_booking_id
      AND job_type = 'set_lifecycle_post_event'
      AND status = 'pending';

    INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
    VALUES (
      p_booking_id,
      'auto_lifecycle_post_event',
      'host',
      jsonb_build_object(
        'from_lifecycle', 'in_progress',
        'to_lifecycle', 'post_event',
        'triggered_by', 'host_report_submission',
        'event_end', v_event_end,
        'timestamp', now()
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'transitioned', v_transitioned,
    'duplicate', v_duplicate,
    'stored_rating', v_marker.review_rating,
    'stored_comment', v_marker.review_comment,
    'event_date', v_booking.event_date,
    'event_type', v_booking.event_type
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_guest_report(uuid, text, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_guest_report(uuid, text, jsonb, jsonb) TO anon, authenticated, service_role;
