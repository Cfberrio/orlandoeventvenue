-- Production Schedule (run of show) for bookings with a production package.
--
-- Before: guests filled a Google Doc ("MAIN PRODUCTION DOC") with a
-- projection table (order, time, duration, description, file/URL, special
-- instructions) plus audio/lighting notes, and the office checked it by hand.
-- Now: the guest fills a guided form at /production, reached with the
-- reservation number or the booking email, or straight from the email button
-- (access token). The production staff and the office read it in the
-- booking.
--
-- Decided by Cristian 2026-12-02:
--   * Entry with reservation number OR email (same as /accesscode).
--   * Guests can upload files (500 MB max each) or paste links.
--   * Editable until 24 hours before the event starts; read-only after.
--   * The request email goes out 7 days before the event once the booking is
--     fully paid (cron below); the office can resend it from the booking.
--
-- Guests have no session: every guest read/write goes through the SECURITY
-- DEFINER functions below, keyed by the access token. The tables are closed
-- to anon; admins and active staff can read.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.production_schedules (
  booking_id uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE CASCADE,
  access_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  audio_needed boolean,
  lighting_preset text,
  lighting_notes text,
  general_notes text,
  contact_phone text,
  status text NOT NULL DEFAULT 'not_started',
  submitted_at timestamptz,
  request_last_sent_at timestamptz,
  request_send_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT production_schedules_status_check
    CHECK (status IN ('not_started', 'draft', 'submitted')),
  CONSTRAINT production_schedules_lighting_check
    CHECK (lighting_preset IS NULL OR lighting_preset IN ('normal', 'dimmed', 'spotlight', 'custom')),
  CONSTRAINT production_schedules_items_array CHECK (jsonb_typeof(items) = 'array')
);

COMMENT ON TABLE public.production_schedules IS
  'Run of show for production-package bookings, filled by the guest at /production. Guest access only through production_schedule_open/save.';

-- Registry of uploaded files. A row is written (service role, edge function
-- production-media-upload) before the signed upload URL is handed out, so
-- production_schedule_save only accepts paths that belong to the booking.
CREATE TABLE IF NOT EXISTS public.production_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  path text NOT NULL UNIQUE,
  file_name text NOT NULL,
  content_type text NOT NULL,
  size_bytes bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS production_media_booking_idx ON public.production_media (booking_id);

ALTER TABLE public.production_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_media ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.production_schedules FROM anon, authenticated;
REVOKE ALL ON public.production_media FROM anon, authenticated;
GRANT SELECT ON public.production_schedules TO authenticated;
GRANT SELECT ON public.production_media TO authenticated;
GRANT ALL ON public.production_schedules TO service_role;
GRANT ALL ON public.production_media TO service_role;

DROP POLICY IF EXISTS "Admins and staff read production schedules" ON public.production_schedules;
CREATE POLICY "Admins and staff read production schedules"
ON public.production_schedules FOR SELECT TO authenticated
USING (public.has_role(auth.uid(), 'admin'::app_role) OR public.is_active_staff(auth.uid()));

DROP POLICY IF EXISTS "Admins and staff read production media" ON public.production_media;
CREATE POLICY "Admins and staff read production media"
ON public.production_media FOR SELECT TO authenticated
USING (public.has_role(auth.uid(), 'admin'::app_role) OR public.is_active_staff(auth.uid()));

-- ---------------------------------------------------------------------------
-- 2. Storage bucket (private). Uploads only through signed upload URLs from
--    the edge function; downloads for admins and active staff.
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'production-media', 'production-media', false, 524288000,
  ARRAY[
    'video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v',
    'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/heic',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-powerpoint',
    'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/x-m4a', 'audio/aac'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Admins and staff read production media files" ON storage.objects;
CREATE POLICY "Admins and staff read production media files" ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'production-media'
  AND (public.has_role(auth.uid(), 'admin'::app_role) OR public.is_active_staff(auth.uid()))
);

-- ---------------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------------
-- Effective production package: the booking's own package, else the latest
-- paid, not voided add-on invoice that carries one (a package bought later
-- by add-on invoice is not written to bookings.package; see
-- 20261118150000_staff_paid_addons.sql).
CREATE OR REPLACE FUNCTION public._booking_production_package(p_booking_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT jsonb_build_object('package', b.package::text,
                               'start_time', b.package_start_time::text,
                               'end_time', b.package_end_time::text)
       FROM public.bookings b
      WHERE b.id = p_booking_id AND b.package <> 'none'),
    (SELECT jsonb_build_object('package', i.package,
                               'start_time', i.package_start_time,
                               'end_time', i.package_end_time)
       FROM public.booking_addon_invoices i
      WHERE i.booking_id = p_booking_id
        AND i.payment_status = 'paid'
        AND i.voided_at IS NULL
        AND COALESCE(i.package, 'none') <> 'none'
      ORDER BY i.paid_at DESC NULLS LAST
      LIMIT 1),
    jsonb_build_object('package', 'none', 'start_time', NULL, 'end_time', NULL)
  );
$function$;
REVOKE ALL ON FUNCTION public._booking_production_package(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._booking_production_package(uuid) TO authenticated, service_role;

-- Guests can edit until 24 hours before the event starts (Cristian 2026-12-02).
CREATE OR REPLACE FUNCTION public._production_edit_deadline(p_booking_id uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT public._booking_event_start_at(p_booking_id) - interval '24 hours';
$function$;
REVOKE ALL ON FUNCTION public._production_edit_deadline(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._production_edit_deadline(uuid) TO service_role;

-- One JSON shape for the guest page (open and save return the same thing).
CREATE OR REPLACE FUNCTION public._production_schedule_payload(p_booking_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'token', s.access_token,
    'booking', jsonb_build_object(
      'reservation_number', b.reservation_number,
      'full_name', b.full_name,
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
      'contact_phone', s.contact_phone,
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
REVOKE ALL ON FUNCTION public._production_schedule_payload(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._production_schedule_payload(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. production_schedule_open: token, or reservation number, or email.
--    Creates the schedule row on first open. Errors:
--      lookup_required, reservation_not_found, no_production_package,
--      reservation_inactive, event_passed
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.production_schedule_open(
  p_token uuid DEFAULT NULL,
  p_reservation_number text DEFAULT NULL,
  p_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_res text := nullif(trim(p_reservation_number), '');
  v_email text := nullif(lower(trim(p_email)), '');
  v_res_norm text;
  v_b record;
BEGIN
  IF p_token IS NOT NULL THEN
    SELECT b.id, b.package, b.status, b.lifecycle_status
      INTO v_b
      FROM public.production_schedules s
      JOIN public.bookings b ON b.id = s.booking_id
     WHERE s.access_token = p_token;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'reservation_not_found' USING ERRCODE = 'P0002';
    END IF;
  ELSIF v_res IS NOT NULL THEN
    v_res_norm := public.normalize_reservation_number(v_res);
    SELECT b.id, b.package, b.status, b.lifecycle_status
      INTO v_b
      FROM public.bookings b
     WHERE b.reservation_number IS NOT NULL
       AND (upper(trim(b.reservation_number)) = upper(v_res)
            OR (v_res_norm <> '' AND public.normalize_reservation_number(b.reservation_number) = v_res_norm))
     ORDER BY (upper(trim(b.reservation_number)) = upper(v_res)) DESC, b.event_date DESC
     LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'reservation_not_found' USING ERRCODE = 'P0002';
    END IF;
  ELSIF v_email IS NOT NULL THEN
    -- The next production booking that has not ended; else the most recent
    -- booking on that email, so the error says why.
    SELECT b.id, b.package, b.status, b.lifecycle_status
      INTO v_b
      FROM public.bookings b
     WHERE lower(trim(b.email)) = v_email
     ORDER BY (public._booking_production_package(b.id) ->> 'package' <> 'none'
               AND b.status NOT IN ('cancelled', 'declined')
               AND COALESCE(b.lifecycle_status, '') <> 'cancelled'
               AND public._booking_event_end_at(b.id) > now()) DESC,
              CASE WHEN public._booking_event_end_at(b.id) > now() THEN b.event_date END ASC NULLS LAST,
              b.event_date DESC
     LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'reservation_not_found' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    RAISE EXCEPTION 'lookup_required' USING ERRCODE = '22023';
  END IF;

  IF v_b.status IN ('cancelled', 'declined') OR COALESCE(v_b.lifecycle_status, '') = 'cancelled' THEN
    RAISE EXCEPTION 'reservation_inactive' USING ERRCODE = 'P0001';
  END IF;
  IF public._booking_production_package(v_b.id) ->> 'package' = 'none' THEN
    RAISE EXCEPTION 'no_production_package' USING ERRCODE = 'P0001';
  END IF;
  IF public._booking_event_end_at(v_b.id) <= now() THEN
    RAISE EXCEPTION 'event_passed' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.production_schedules (booking_id)
  VALUES (v_b.id)
  ON CONFLICT (booking_id) DO NOTHING;

  RETURN public._production_schedule_payload(v_b.id);
END;
$function$;

REVOKE ALL ON FUNCTION public.production_schedule_open(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.production_schedule_open(uuid, text, text) TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. production_schedule_save: autosave (p_submit = false) or submit.
--    Errors: reservation_not_found, reservation_inactive, editing_closed,
--            invalid_schedule:<reason>
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.production_schedule_save(
  p_token uuid,
  p_schedule jsonb,
  p_submit boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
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

  -- Validation. The page validates too; this is the guard.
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

  v_was_submitted := v_s.status = 'submitted';

  UPDATE public.production_schedules
     SET items = v_items,
         audio_needed = v_audio,
         lighting_preset = v_lighting,
         lighting_notes = nullif(trim(COALESCE(p_schedule ->> 'lighting_notes', '')), ''),
         general_notes = nullif(trim(COALESCE(p_schedule ->> 'general_notes', '')), ''),
         contact_phone = nullif(trim(COALESCE(p_schedule ->> 'contact_phone', '')), ''),
         -- An autosave after submit keeps it submitted: the latest version is
         -- what the technician reads.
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

REVOKE ALL ON FUNCTION public.production_schedule_save(uuid, jsonb, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.production_schedule_save(uuid, jsonb, boolean) TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5b. claim_production_media_slot: registers one upload atomically (row lock on
--     the schedule), so parallel requests cannot pass the file/byte quota.
--     Service role only (edge function production-media-upload).
--     Quota per booking: 60 files, 5 GB. Errors: reservation_not_found,
--     reservation_inactive, editing_closed, too_many_files, quota_exceeded.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_production_media_slot(
  p_token uuid, p_path text, p_file_name text, p_content_type text, p_size bigint
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_s public.production_schedules%ROWTYPE;
  v_b record;
  v_count integer;
  v_bytes bigint;
BEGIN
  SELECT * INTO v_s FROM public.production_schedules WHERE access_token = p_token FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'reservation_not_found' USING ERRCODE = 'P0002';
  END IF;
  SELECT b.id, b.status, b.lifecycle_status INTO v_b FROM public.bookings b WHERE b.id = v_s.booking_id;
  IF v_b.status IN ('cancelled', 'declined') OR COALESCE(v_b.lifecycle_status, '') = 'cancelled'
     OR public._booking_production_package(v_b.id) ->> 'package' = 'none' THEN
    RAISE EXCEPTION 'reservation_inactive' USING ERRCODE = 'P0001';
  END IF;
  IF now() >= public._production_edit_deadline(v_b.id) THEN
    RAISE EXCEPTION 'editing_closed' USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*), COALESCE(sum(size_bytes), 0) INTO v_count, v_bytes
    FROM public.production_media WHERE booking_id = v_b.id;
  IF v_count >= 60 THEN
    RAISE EXCEPTION 'too_many_files' USING ERRCODE = 'P0001';
  END IF;
  IF v_bytes + p_size > 5368709120 THEN
    RAISE EXCEPTION 'quota_exceeded' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.production_media (booking_id, path, file_name, content_type, size_bytes)
  VALUES (v_b.id, p_path, p_file_name, p_content_type, p_size);
  RETURN v_b.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.claim_production_media_slot(uuid, text, text, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_production_media_slot(uuid, text, text, text, bigint) TO service_role;

-- ---------------------------------------------------------------------------
-- 6. Cron: request emails, hourly 13:15–23:15 UTC (about 8–9 AM to 6–7 PM
--    Orlando). The edge function picks fully paid production bookings whose
--    event is within 7 days and claims each send once (guest_message_sends).
--    config.toml crons never run in this project; pg_cron is the scheduler.
-- ---------------------------------------------------------------------------
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'production-schedule-requests') THEN
    PERFORM cron.unschedule('production-schedule-requests');
  END IF;
  PERFORM cron.schedule('production-schedule-requests', '15 13-23 * * *', $cmd$SELECT net.http_post(
    url := 'https://vsvsgesgqjtwutadcshi.supabase.co/functions/v1/send-production-schedule-request',
    headers := '{"Content-Type": "application/json"}'::jsonb || public._internal_call_headers(),
    body := '{"mode": "sweep"}'::jsonb
  ) AS request_id$cmd$);
END
$cron$;
