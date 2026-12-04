-- ClickUp 1dfqjx6wzvp (2026-12-03): browser errors were recorded nowhere.
-- The staff portal failed for every staff member from 11/30 to 12/3 and the
-- office learned it only when Marielysa told Luis. Browsers now report errors
-- here and daily-health-check puts them in the morning email.
--
-- Writes go through log_client_error (SECURITY DEFINER), never a direct anon
-- INSERT: no anon policy and no .select() after insert to break (the popup
-- outage, 4186818). The function truncates input, folds repeats of the same
-- error into one row per day, and stops accepting new rows past a daily cap
-- so a bot cannot fill the table.
--
-- Known limit: the function is open to anon, so a determined script can fill
-- one source's daily cap and hide that day's new errors of that source. The
-- cap is per source so a flood of "window" noise cannot hide "query" or
-- "render" failures. Closing this fully needs a rate-limited edge function.

CREATE TABLE IF NOT EXISTS public.client_errors (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day         date NOT NULL DEFAULT (now() AT TIME ZONE 'America/New_York')::date,
  fingerprint text NOT NULL,
  source      text NOT NULL,
  message     text NOT NULL,
  stack       text,
  path        text,
  user_agent  text,
  occurrences integer NOT NULL DEFAULT 1,
  first_seen  timestamptz NOT NULL DEFAULT now(),
  last_seen   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT client_errors_fingerprint_day UNIQUE (fingerprint, day)
);

CREATE INDEX IF NOT EXISTS client_errors_last_seen_idx ON public.client_errors (last_seen DESC);

ALTER TABLE public.client_errors ENABLE ROW LEVEL SECURITY;
-- No policies: browsers write only through the function below; the service
-- role (daily-health-check) reads.
REVOKE ALL ON public.client_errors FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.log_client_error(
  p_source text,
  p_message text,
  p_stack text DEFAULT NULL,
  p_path text DEFAULT NULL,
  p_user_agent text DEFAULT NULL
)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_day date := (now() AT TIME ZONE 'America/New_York')::date;
  v_source text := left(coalesce(nullif(trim(p_source), ''), 'unknown'), 40);
  v_message text := left(coalesce(nullif(trim(p_message), ''), '(no message)'), 500);
  v_path text;
  v_fp text;
BEGIN
  -- Path without query/hash; booking ids and invoice numbers folded so one bug
  -- on many bookings is one row, and no pay link is stored.
  v_path := split_part(split_part(coalesce(p_path, ''), '?', 1), '#', 1);
  v_path := regexp_replace(v_path, '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', ':id', 'g');
  v_path := regexp_replace(v_path, '^/pay/[^/]+', '/pay/:invoice');
  v_path := left(v_path, 200);

  v_fp := md5(v_source || '|' || v_message || '|' || v_path);

  UPDATE public.client_errors
     SET occurrences = least(occurrences + 1, 1000000),
         last_seen = now()
   WHERE fingerprint = v_fp AND day = v_day;
  IF FOUND THEN
    RETURN;
  END IF;

  -- Daily cap on distinct errors per source: past it, new ones are dropped.
  IF (SELECT count(*) FROM public.client_errors WHERE day = v_day AND source = v_source) >= 300 THEN
    RETURN;
  END IF;

  INSERT INTO public.client_errors (day, fingerprint, source, message, stack, path, user_agent)
  VALUES (v_day, v_fp, v_source, v_message, left(p_stack, 2000), v_path, left(p_user_agent, 300))
  ON CONFLICT (fingerprint, day) DO UPDATE
    SET occurrences = least(public.client_errors.occurrences + 1, 1000000),
        last_seen = now();
END;
$function$;

REVOKE ALL ON FUNCTION public.log_client_error(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.log_client_error(text, text, text, text, text) TO anon, authenticated;
