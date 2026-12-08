-- Production Schedule uploads: bigger limit + automatic deletion after the event.
-- ClickUp 1dfqjx6x6e5, Luis 2026-12-08:
--   "Raise the upload limit as high as we can hold" and "delete all Production
--   Schedule uploads automatically after the event is over".
--
-- Decided by Cristian 2026-12-08:
--   * 2 GB per file (was 500 MB). Lovable Cloud's project-wide upload limit
--     defaults to 2 GB (max 5 GB). Uploads go from the browser in one request
--     with no resume, so a bigger file on guest wifi mostly fails halfway.
--     YouTube / Google Drive links remain the path for anything larger.
--   * 10 GB per booking (was 5 GB), 60 files. Files are kept for days, not
--     months, so storage cost stays near zero. The bytes live in Storage, not
--     in Postgres; the database only holds one small row per file.
--   * Files are deleted 4 hours after the event ends, by a daily run at
--     10:15 UTC (about 5-6 AM Orlando): in practice, the morning after.
--     Text, times, links and notes of the schedule stay; only files go.
--
-- Storage rows cannot be deleted with SQL (storage.protect_delete), so the
-- deletion runs in the edge function production-media-purge, which calls the
-- Storage API and then records the result here.

-- ---------------------------------------------------------------------------
-- 1. Limits
-- ---------------------------------------------------------------------------
UPDATE storage.buckets
   SET file_size_limit = 2147483648  -- 2 GB
 WHERE id = 'production-media';

-- Purge bookkeeping (before the claim function, which reads media_purged_at).
ALTER TABLE public.production_schedules
  ADD COLUMN IF NOT EXISTS media_purged_at timestamptz,
  ADD COLUMN IF NOT EXISTS media_purged_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS media_purged_bytes bigint NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.production_schedules.media_purged_at IS
  'When production-media-purge deleted the uploaded files (4 hours after the event ends). Text, links and notes stay.';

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
  IF v_bytes + p_size > 10737418240 THEN  -- 10 GB per booking
    RAISE EXCEPTION 'quota_exceeded' USING ERRCODE = 'P0001';
  END IF;

  -- A booking purged earlier and then moved to a later date gets new files:
  -- the staff view must not show them as deleted.
  IF v_s.media_purged_at IS NOT NULL THEN
    UPDATE public.production_schedules SET media_purged_at = NULL WHERE booking_id = v_b.id;
  END IF;

  INSERT INTO public.production_media (booking_id, path, file_name, content_type, size_bytes)
  VALUES (v_b.id, p_path, p_file_name, p_content_type, p_size);
  RETURN v_b.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.claim_production_media_slot(uuid, text, text, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_production_media_slot(uuid, text, text, text, bigint) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Purge bookkeeping
-- ---------------------------------------------------------------------------
-- Files due for deletion: every registered file of a booking whose event
-- ended at least p_grace ago. Status does not matter: a cancelled booking's
-- files go once its (old) event time has passed, so a booking reinstated
-- before its date keeps them.
CREATE OR REPLACE FUNCTION public.production_media_purge_candidates(
  p_grace interval DEFAULT interval '4 hours',
  p_limit integer DEFAULT 1000
)
RETURNS TABLE (booking_id uuid, path text, size_bytes bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT m.booking_id, m.path, m.size_bytes
    FROM public.production_media m
   WHERE public._booking_event_end_at(m.booking_id) <= now() - p_grace
   ORDER BY m.booking_id, m.created_at
   LIMIT GREATEST(1, LEAST(p_limit, 5000));
$function$;
REVOKE ALL ON FUNCTION public.production_media_purge_candidates(interval, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.production_media_purge_candidates(interval, integer) TO service_role;

-- Called after the Storage API removed p_paths: drops their registry rows,
-- removes those files from the schedule items and stamps the schedule. Only
-- paths that belong to the booking are touched.
-- The items must lose the files too: production_schedule_save refuses any
-- file path that is not in production_media, so a purged booking moved to a
-- later date could not be saved at all.
-- Idempotent: a second call with the same paths deletes nothing and adds 0.
CREATE OR REPLACE FUNCTION public.production_media_mark_purged(p_booking_id uuid, p_paths text[])
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_count integer;
  v_bytes bigint;
BEGIN
  WITH gone AS (
    DELETE FROM public.production_media
     WHERE booking_id = p_booking_id AND path = ANY (p_paths)
    RETURNING size_bytes
  )
  SELECT count(*), COALESCE(sum(size_bytes), 0) INTO v_count, v_bytes FROM gone;

  UPDATE public.production_schedules s
     SET items = (
       SELECT COALESCE(jsonb_agg(
                CASE WHEN jsonb_typeof(t.it -> 'files') = 'array' THEN
                  jsonb_set(t.it, '{files}', (
                    SELECT COALESCE(jsonb_agg(f.v ORDER BY f.n), '[]'::jsonb)
                      FROM jsonb_array_elements(t.it -> 'files') WITH ORDINALITY AS f(v, n)
                     WHERE NOT (COALESCE(f.v ->> 'path', '') = ANY (p_paths))
                  ))
                ELSE t.it END
                ORDER BY t.ord), '[]'::jsonb)
         FROM jsonb_array_elements(s.items) WITH ORDINALITY AS t(it, ord)
     )
   WHERE s.booking_id = p_booking_id
     AND EXISTS (
       SELECT 1
         FROM jsonb_array_elements(s.items) i,
              jsonb_array_elements(CASE WHEN jsonb_typeof(i -> 'files') = 'array' THEN i -> 'files' ELSE '[]'::jsonb END) f
        WHERE f ->> 'path' = ANY (p_paths)
     );

  IF v_count > 0 THEN
    UPDATE public.production_schedules
       SET media_purged_at = now(),
           media_purged_count = media_purged_count + v_count,
           media_purged_bytes = media_purged_bytes + v_bytes
     WHERE booking_id = p_booking_id;
  END IF;
  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.production_media_mark_purged(uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.production_media_mark_purged(uuid, text[]) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Health check: files still stored 2+ days after the event mean the purge
--    is failing (daily-health-check alerts on it).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.production_media_overdue(p_after interval DEFAULT interval '2 days')
RETURNS TABLE (files integer, bookings integer, reservation_numbers text[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT count(*)::integer,
         count(DISTINCT m.booking_id)::integer,
         (array_agg(DISTINCT b.reservation_number))[1:10]
    FROM public.production_media m
    JOIN public.bookings b ON b.id = m.booking_id
   WHERE public._booking_event_end_at(m.booking_id) <= now() - p_after;
$function$;
REVOKE ALL ON FUNCTION public.production_media_overdue(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.production_media_overdue(interval) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Cron: daily 10:15 UTC (about 5:15 AM EST / 6:15 AM EDT).
--    config.toml crons never run in this project; pg_cron is the scheduler.
-- ---------------------------------------------------------------------------
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'production-media-purge') THEN
    PERFORM cron.unschedule('production-media-purge');
  END IF;
  PERFORM cron.schedule('production-media-purge', '15 10 * * *', $cmd$SELECT net.http_post(
    url := 'https://vsvsgesgqjtwutadcshi.supabase.co/functions/v1/production-media-purge',
    headers := '{"Content-Type": "application/json"}'::jsonb || public._internal_call_headers(),
    body := '{"mode": "sweep"}'::jsonb
  ) AS request_id$cmd$);
END
$cron$;
