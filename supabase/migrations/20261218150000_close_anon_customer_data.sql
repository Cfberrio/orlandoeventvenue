-- Close what the public (anon) key could still reach. ClickUp 1dfqjx70u48.
--
-- 1. Customer data by reservation number. get_access_code_for_reservation,
--    get_guest_report_window and production_schedule_open answered a bare
--    reservation number (or email) with the client's full name, email and
--    phone. They now return the first name only, no email, no phone; the
--    production schedule phone comes back masked (***-***-1234).
--    The front only displays the name, and passes email/phone straight into
--    the guest report, so submit_guest_report now takes name/email/phone
--    from the booking row instead of from the browser. production_schedule_save
--    keeps the stored phone when the browser sends the mask back unchanged.
--    No front change is needed, so this migration can ship before or after
--    any publish.
-- 2. Inventory: the "Anyone can ..." policies let anon insert/update/delete
--    inventory. Replaced by admin (user_roles) or active staff
--    (staff_members.user_id, OTP login) on the authenticated role — the same
--    people who use /admin/inventory and /staff/inventory today.
-- 3. brand_prompts and _cron_backup_20260803 had RLS off with full anon
--    grants (read + delete). Only edge functions with the service role use
--    brand_prompts; the backup is unused. RLS on, anon/authenticated revoked.

-- ---------------------------------------------------------------- helpers

CREATE OR REPLACE FUNCTION public._first_name(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT nullif(regexp_replace(split_part(btrim(COALESCE(p_name, '')), ' ', 1), '[,;.]+$', ''), '');
$$;

CREATE OR REPLACE FUNCTION public._mask_phone(p_phone text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN nullif(btrim(COALESCE(p_phone, '')), '') IS NULL THEN NULL
    WHEN length(regexp_replace(p_phone, '\D', '', 'g')) < 4 THEN '***'
    ELSE '***-***-' || right(regexp_replace(p_phone, '\D', '', 'g'), 4)
  END;
$$;

REVOKE ALL ON FUNCTION public._first_name(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._mask_phone(text) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------- 1a. access code lookup (anon)

CREATE OR REPLACE FUNCTION public.get_access_code_for_reservation(p_reservation_number text DEFAULT NULL::text, p_email text DEFAULT NULL::text)
 RETURNS TABLE(code text, label text, access_released boolean, booking_id uuid, reservation_number text, full_name text, email text, phone text, event_date date, start_time time without time zone, end_time time without time zone, event_type text, host_report_step text, is_recurring boolean, expires_on date, entry_steps jsonb, lighting_steps jsonb, wifi_network text, wifi_password text, venue_rules jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_booking record;
  v_recurring record;
  v_has_booking boolean := false;
  v_has_recurring boolean := false;
  v_res text;
  v_res_norm text;
  v_email text;
  v_release timestamptz;
  v_close timestamptz;
  v_end_date date;
  v_today date;
BEGIN
  v_res   := nullif(trim(p_reservation_number), '');
  v_email := nullif(trim(p_email), '');

  IF v_res IS NULL AND v_email IS NULL THEN
    RAISE EXCEPTION 'reservation_number_or_email_required' USING ERRCODE = '22023';
  END IF;

  v_res_norm := public.normalize_reservation_number(v_res);
  IF v_res IS NOT NULL AND v_res_norm = '' THEN
    RAISE EXCEPTION 'reservation_not_found' USING ERRCODE = 'P0002';
  END IF;

  v_today := (now() AT TIME ZONE 'America/New_York')::date;

  IF v_res IS NOT NULL THEN
    SELECT r.* INTO v_recurring
    FROM public.recurring_access_codes r
    WHERE upper(trim(r.reservation_number)) = upper(v_res)
    LIMIT 1;
    v_has_recurring := FOUND;

    IF NOT v_has_recurring THEN
      SELECT r.* INTO v_recurring
      FROM public.recurring_access_codes r
      WHERE public.normalize_reservation_number(r.reservation_number) = v_res_norm
      ORDER BY r.expires_on DESC
      LIMIT 1;
      v_has_recurring := FOUND;
    END IF;
  ELSE
    SELECT b.id, b.reservation_number, b.full_name, b.event_date, b.start_time, b.end_time,
           b.event_type, b.host_report_step, b.status
      INTO v_booking
    FROM public.bookings b
    WHERE lower(trim(b.email)) = lower(v_email)
      AND b.status NOT IN ('cancelled', 'declined')
    ORDER BY b.event_date DESC
    LIMIT 1;
    v_has_booking := FOUND;

    IF NOT v_has_booking THEN
      SELECT r.* INTO v_recurring
      FROM public.recurring_access_codes r
      WHERE r.email IS NOT NULL AND lower(trim(r.email)) = lower(v_email)
      ORDER BY r.expires_on DESC
      LIMIT 1;
      v_has_recurring := FOUND;
    END IF;
  END IF;

  IF v_has_recurring THEN
    IF v_recurring.status = 'paused' THEN
      RAISE EXCEPTION 'recurring_code_paused' USING ERRCODE = 'P0001';
    END IF;
    IF v_today < v_recurring.valid_from OR v_today > v_recurring.expires_on THEN
      RAISE EXCEPTION 'recurring_code_expired' USING ERRCODE = 'P0001';
    END IF;

    RETURN QUERY
    SELECT vac.code, vac.label, true,
           v_recurring.id, v_recurring.reservation_number, public._first_name(v_recurring.holder_name),
           NULL::text, NULL::text, v_today, NULL::time, NULL::time,
           NULL::text, NULL::text, true, v_recurring.expires_on,
           vc.entry_steps, vc.lighting_steps, vc.wifi_network, vc.wifi_password, vc.venue_rules
    FROM public.venue_access_code vac
    LEFT JOIN public.venue_access_content vc ON vc.id = 1
    WHERE vac.id = 1;
    RETURN;
  END IF;

  IF NOT v_has_booking AND v_res IS NOT NULL AND v_email IS NOT NULL THEN
    SELECT b.id, b.reservation_number, b.full_name, b.event_date, b.start_time, b.end_time,
           b.event_type, b.host_report_step, b.status
      INTO v_booking
    FROM public.bookings b
    WHERE upper(trim(b.reservation_number)) = upper(v_res)
      AND lower(trim(b.email)) = lower(v_email)
    LIMIT 1;
    v_has_booking := FOUND;

    IF NOT v_has_booking THEN
      SELECT b.id, b.reservation_number, b.full_name, b.event_date, b.start_time, b.end_time,
             b.event_type, b.host_report_step, b.status
        INTO v_booking
      FROM public.bookings b
      WHERE public.normalize_reservation_number(b.reservation_number) = v_res_norm
        AND lower(trim(b.email)) = lower(v_email)
      ORDER BY b.event_date DESC
      LIMIT 1;
      v_has_booking := FOUND;
    END IF;
  ELSIF NOT v_has_booking AND v_res IS NOT NULL THEN
    SELECT b.id, b.reservation_number, b.full_name, b.event_date, b.start_time, b.end_time,
           b.event_type, b.host_report_step, b.status
      INTO v_booking
    FROM public.bookings b
    WHERE upper(trim(b.reservation_number)) = upper(v_res)
    LIMIT 1;
    v_has_booking := FOUND;

    IF NOT v_has_booking THEN
      SELECT b.id, b.reservation_number, b.full_name, b.event_date, b.start_time, b.end_time,
             b.event_type, b.host_report_step, b.status
        INTO v_booking
      FROM public.bookings b
      WHERE public.normalize_reservation_number(b.reservation_number) = v_res_norm
      ORDER BY b.event_date DESC
      LIMIT 1;
      v_has_booking := FOUND;
    END IF;
  END IF;

  IF NOT v_has_booking THEN
    RAISE EXCEPTION 'reservation_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_booking.status IN ('cancelled', 'declined') THEN
    RAISE EXCEPTION 'reservation_inactive' USING ERRCODE = 'P0001';
  END IF;

  v_close := public._booking_event_end_at(v_booking.id);

  IF now() > v_close THEN
    RAISE EXCEPTION 'access_window_closed' USING ERRCODE = 'P0001';
  END IF;

  IF v_booking.start_time IS NOT NULL THEN
    v_release := GREATEST(
                  ((v_booking.event_date::text || ' ' || v_booking.start_time::text)::timestamp
                    AT TIME ZONE 'America/New_York') - interval '1 hour',
                  (v_booking.event_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'America/New_York');
  ELSE
    v_release := (v_booking.event_date::text || ' 00:00:00')::timestamp
                 AT TIME ZONE 'America/New_York';
  END IF;

  IF now() < v_release THEN
    RETURN QUERY
    SELECT NULL::text, NULL::text, false,
           v_booking.id, v_booking.reservation_number, public._first_name(v_booking.full_name),
           NULL::text, NULL::text, v_booking.event_date, v_booking.start_time,
           v_booking.end_time, v_booking.event_type, v_booking.host_report_step,
           false, NULL::date,
           NULL::jsonb, NULL::jsonb, NULL::text, NULL::text, NULL::jsonb;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT vac.code, vac.label, true,
         v_booking.id, v_booking.reservation_number, public._first_name(v_booking.full_name),
         NULL::text, NULL::text, v_booking.event_date, v_booking.start_time,
         v_booking.end_time, v_booking.event_type, v_booking.host_report_step,
         false, NULL::date,
         vc.entry_steps, vc.lighting_steps, vc.wifi_network, vc.wifi_password, vc.venue_rules
  FROM public.venue_access_code vac
  LEFT JOIN public.venue_access_content vc ON vc.id = 1
  WHERE vac.id = 1;
END;
$function$;

-- ---------------------------------------- 1b. guest report window (anon)

CREATE OR REPLACE FUNCTION public.get_guest_report_window(p_reservation_number text DEFAULT NULL::text, p_email text DEFAULT NULL::text)
 RETURNS TABLE(booking_id uuid, reservation_number text, full_name text, email text, phone text, event_date date, start_time time without time zone, end_time time without time zone, event_type text, event_ended_at timestamp with time zone, report_opens_at timestamp with time zone, report_open_until timestamp with time zone, report_is_open boolean, report_submitted boolean)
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

  SELECT b.id, b.reservation_number, b.full_name, b.event_date, b.start_time,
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
  SELECT v_b.id, v_b.reservation_number, public._first_name(v_b.full_name), NULL::text, NULL::text,
         v_b.event_date, v_b.start_time, v_b.end_time, v_b.event_type, v_end,
         v_end - interval '1 hour',
         v_end + interval '6 hours',
         now() >= v_end - interval '1 hour',
         EXISTS (SELECT 1 FROM public.guest_report_submissions g WHERE g.booking_id = v_b.id)
         OR EXISTS (SELECT 1 FROM public.booking_host_reports h WHERE h.booking_id = v_b.id);
END;
$function$;

-- ------------------------- 1c. guest report: contact data from the booking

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

  -- Name, email and phone come from the booking: the public lookups no longer
  -- hand them to the browser, and the browser should not be able to set them.
  SELECT id, reservation_number, event_date, start_time, end_time, event_type, status, lifecycle_status,
         full_name, email, phone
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
    v_booking.full_name,
    v_booking.email,
    v_booking.phone,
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
      'guest_name', v_booking.full_name,
      'guest_email', v_booking.email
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
      v_booking.full_name,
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

-- ------------------------------- 1d. production schedule payload (anon)

CREATE OR REPLACE FUNCTION public._production_schedule_payload(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'token', s.access_token,
    'booking', jsonb_build_object(
      'reservation_number', b.reservation_number,
      'full_name', public._first_name(b.full_name),
      'event_date', b.event_date,
      'start_time', b.start_time,
      'end_time', b.end_time,
      'event_type', b.event_type,
      'package', pp ->> 'package',
      'package_start_time', pp ->> 'start_time',
      'package_end_time', pp ->> 'end_time'
    ),
    'schedule', jsonb_build_object(
      'items', s.items,
      'audio_needed', s.audio_needed,
      'lighting_preset', s.lighting_preset,
      'lighting_notes', s.lighting_notes,
      'general_notes', s.general_notes,
      'contact_phone', public._mask_phone(s.contact_phone),
      'status', s.status,
      'submitted_at', s.submitted_at,
      'updated_at', s.updated_at
    ),
    'edit_deadline', public._production_edit_deadline(b.id),
    'editable', now() < public._production_edit_deadline(b.id)
  )
  FROM public.bookings b
  JOIN public.production_schedules s ON s.booking_id = b.id
  CROSS JOIN LATERAL (SELECT public._booking_production_package(b.id) AS pp) x
  WHERE b.id = p_booking_id;
$function$;

-- --------------- 1e. production schedule save: the mask keeps the stored phone

CREATE OR REPLACE FUNCTION public.production_schedule_save(p_token uuid, p_schedule jsonb, p_submit boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_s public.production_schedules%ROWTYPE;
  v_b record;
  v_items jsonb := COALESCE(p_schedule -> 'items', '[]'::jsonb);
  v_item jsonb;
  v_kind text;
  v_link text;
  v_path text;
  v_time text;
  v_lighting text := nullif(trim(COALESCE(p_schedule ->> 'lighting_preset', '')), '');
  v_audio boolean;
  v_was_submitted boolean;
  v_phone text := nullif(trim(COALESCE(p_schedule ->> 'contact_phone', '')), '');
BEGIN
  IF p_token IS NULL OR p_schedule IS NULL OR jsonb_typeof(p_schedule) <> 'object' THEN
    RAISE EXCEPTION 'invalid_schedule:payload' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_s FROM public.production_schedules WHERE access_token = p_token FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'reservation_not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT b.id, b.package, b.status, b.lifecycle_status, b.reservation_number
    INTO v_b FROM public.bookings b WHERE b.id = v_s.booking_id;
  IF v_b.status IN ('cancelled', 'declined') OR COALESCE(v_b.lifecycle_status, '') = 'cancelled'
     OR public._booking_production_package(v_b.id) ->> 'package' = 'none' THEN
    RAISE EXCEPTION 'reservation_inactive' USING ERRCODE = 'P0001';
  END IF;
  IF now() >= public._production_edit_deadline(v_b.id) THEN
    RAISE EXCEPTION 'editing_closed' USING ERRCODE = 'P0001';
  END IF;

  IF jsonb_typeof(v_items) <> 'array' THEN
    RAISE EXCEPTION 'invalid_schedule:items' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(v_items) > 40 THEN
    RAISE EXCEPTION 'invalid_schedule:too_many_items' USING ERRCODE = '22023';
  END IF;
  IF pg_column_size(p_schedule) > 262144 THEN
    RAISE EXCEPTION 'invalid_schedule:too_large' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_items) LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'invalid_schedule:item' USING ERRCODE = '22023';
    END IF;
    v_kind := v_item ->> 'kind';
    IF v_kind IS NULL OR v_kind NOT IN ('video', 'slides', 'image', 'music', 'lighting', 'other') THEN
      RAISE EXCEPTION 'invalid_schedule:kind' USING ERRCODE = '22023';
    END IF;
    IF length(COALESCE(v_item ->> 'title', '')) > 200
       OR length(COALESCE(v_item ->> 'notes', '')) > 4000 THEN
      RAISE EXCEPTION 'invalid_schedule:too_long' USING ERRCODE = '22023';
    END IF;
    FOREACH v_time IN ARRAY ARRAY[v_item ->> 'start_time', v_item ->> 'end_time'] LOOP
      IF v_time IS NOT NULL AND v_time <> '' AND v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
        RAISE EXCEPTION 'invalid_schedule:time' USING ERRCODE = '22023';
      END IF;
    END LOOP;
    IF (v_item ? 'duration_min') AND jsonb_typeof(v_item -> 'duration_min') NOT IN ('null', 'number') THEN
      RAISE EXCEPTION 'invalid_schedule:duration' USING ERRCODE = '22023';
    END IF;
    v_link := nullif(trim(COALESCE(v_item ->> 'link', '')), '');
    IF v_link IS NOT NULL AND (length(v_link) > 2000 OR v_link !~* '^https?://') THEN
      RAISE EXCEPTION 'invalid_schedule:link' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_item -> 'files') = 'array' THEN
      IF jsonb_array_length(v_item -> 'files') > 10 THEN
        RAISE EXCEPTION 'invalid_schedule:too_many_files' USING ERRCODE = '22023';
      END IF;
      FOR v_path IN SELECT f ->> 'path' FROM jsonb_array_elements(v_item -> 'files') f LOOP
        IF v_path IS NULL OR NOT EXISTS (
          SELECT 1 FROM public.production_media m
           WHERE m.path = v_path AND m.booking_id = v_b.id
        ) THEN
          RAISE EXCEPTION 'invalid_schedule:file' USING ERRCODE = '22023';
        END IF;
      END LOOP;
    ELSIF (v_item ? 'files') AND jsonb_typeof(v_item -> 'files') <> 'null' THEN
      RAISE EXCEPTION 'invalid_schedule:files' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF v_lighting IS NOT NULL AND v_lighting NOT IN ('normal', 'dimmed', 'spotlight', 'custom') THEN
    RAISE EXCEPTION 'invalid_schedule:lighting' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_schedule -> 'audio_needed') = 'boolean' THEN
    v_audio := (p_schedule ->> 'audio_needed')::boolean;
  END IF;
  IF length(COALESCE(p_schedule ->> 'lighting_notes', '')) > 4000
     OR length(COALESCE(p_schedule ->> 'general_notes', '')) > 4000
     OR length(COALESCE(p_schedule ->> 'contact_phone', '')) > 40 THEN
    RAISE EXCEPTION 'invalid_schedule:too_long' USING ERRCODE = '22023';
  END IF;

  IF p_submit AND jsonb_array_length(v_items) = 0 THEN
    RAISE EXCEPTION 'invalid_schedule:empty' USING ERRCODE = '22023';
  END IF;

  -- The page shows the stored phone masked. Sending the mask back unchanged
  -- means "keep what is on file", not "replace it with the mask".
  -- A value that still carries the mask's asterisks but was half-edited is
  -- not a phone number either: keep what is on file.
  IF v_phone IS NOT NULL AND position('*' IN v_phone) > 0 THEN
    v_phone := v_s.contact_phone;
  END IF;

  v_was_submitted := v_s.status = 'submitted';

  UPDATE public.production_schedules
     SET items = v_items,
         audio_needed = v_audio,
         lighting_preset = v_lighting,
         lighting_notes = nullif(trim(COALESCE(p_schedule ->> 'lighting_notes', '')), ''),
         general_notes = nullif(trim(COALESCE(p_schedule ->> 'general_notes', '')), ''),
         contact_phone = v_phone,
         status = CASE WHEN p_submit THEN 'submitted'
                       WHEN v_was_submitted AND jsonb_array_length(v_items) > 0 THEN 'submitted'
                       ELSE 'draft' END,
         submitted_at = CASE WHEN p_submit THEN now() ELSE submitted_at END,
         updated_at = now()
   WHERE booking_id = v_b.id;

  IF p_submit THEN
    INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
    VALUES (v_b.id,
            CASE WHEN v_was_submitted THEN 'production_schedule_updated' ELSE 'production_schedule_submitted' END,
            'guest',
            jsonb_build_object('items', jsonb_array_length(v_items),
                               'reservation_number', v_b.reservation_number));
  END IF;

  RETURN public._production_schedule_payload(v_b.id);
END;
$function$;

-- ----------------------------------------------------------- 2. inventory

DROP POLICY IF EXISTS "Anyone can manage inventory_locations" ON public.inventory_locations;
DROP POLICY IF EXISTS "Anyone can add inventory_products" ON public.inventory_products;
DROP POLICY IF EXISTS "Anyone can read inventory_products" ON public.inventory_products;
DROP POLICY IF EXISTS "Anyone can edit inventory_products" ON public.inventory_products;
DROP POLICY IF EXISTS "Anyone can manage inventory_stock" ON public.inventory_stock;

-- Admin (user_roles) or active staff (OTP login). Same people, same actions
-- as before; anon is out. Deleting products stays admin-only (existing policy).
DROP POLICY IF EXISTS "Admin or active staff manage inventory_locations" ON public.inventory_locations;
CREATE POLICY "Admin or active staff manage inventory_locations" ON public.inventory_locations
  FOR ALL TO authenticated
  USING (public.is_admin_or_staff(auth.uid()) OR public.is_active_staff(auth.uid()))
  WITH CHECK (public.is_admin_or_staff(auth.uid()) OR public.is_active_staff(auth.uid()));

DROP POLICY IF EXISTS "Admin or active staff manage inventory_stock" ON public.inventory_stock;
CREATE POLICY "Admin or active staff manage inventory_stock" ON public.inventory_stock
  FOR ALL TO authenticated
  USING (public.is_admin_or_staff(auth.uid()) OR public.is_active_staff(auth.uid()))
  WITH CHECK (public.is_admin_or_staff(auth.uid()) OR public.is_active_staff(auth.uid()));

DROP POLICY IF EXISTS "Admin or active staff read inventory_products" ON public.inventory_products;
CREATE POLICY "Admin or active staff read inventory_products" ON public.inventory_products
  FOR SELECT TO authenticated
  USING (public.is_admin_or_staff(auth.uid()) OR public.is_active_staff(auth.uid()));

DROP POLICY IF EXISTS "Admin or active staff add inventory_products" ON public.inventory_products;
CREATE POLICY "Admin or active staff add inventory_products" ON public.inventory_products
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin_or_staff(auth.uid()) OR public.is_active_staff(auth.uid()));

DROP POLICY IF EXISTS "Admin or active staff edit inventory_products" ON public.inventory_products;
CREATE POLICY "Admin or active staff edit inventory_products" ON public.inventory_products
  FOR UPDATE TO authenticated
  USING (public.is_admin_or_staff(auth.uid()) OR public.is_active_staff(auth.uid()))
  WITH CHECK (public.is_admin_or_staff(auth.uid()) OR public.is_active_staff(auth.uid()));

REVOKE ALL ON public.inventory_locations FROM anon;
REVOKE ALL ON public.inventory_products FROM anon;
REVOKE ALL ON public.inventory_stock FROM anon;

-- ------------------------------------------------- 3. two internal tables

ALTER TABLE public.brand_prompts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.brand_prompts FROM anon, authenticated;

ALTER TABLE public._cron_backup_20260803 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._cron_backup_20260803 FROM anon, authenticated;
