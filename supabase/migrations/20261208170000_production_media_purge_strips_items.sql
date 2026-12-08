-- production_media_mark_purged also removes the deleted files from the
-- schedule items (ClickUp 1dfqjx6x6e5, follow-up to 20261208160000).
--
-- production_schedule_save refuses any file path that is not in
-- production_media. After a purge the items still pointed at the deleted
-- files, so a purged booking moved to a later date could not be saved at all.
-- Now the purge strips exactly the purged paths from every moment; other
-- files, moments, times and links stay. A second call with the same paths
-- changes nothing. Applied to production 2026-12-08.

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
