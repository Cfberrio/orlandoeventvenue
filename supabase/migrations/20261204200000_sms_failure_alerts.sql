-- ClickUp 1dfqjx6x6zd (Luis 12/04): alert the office when a text to a guest fails.
-- Idempotent. Apply BEFORE deploying alert-sms-failures (the function claims
-- rows here); the cron only starts calling once the function exists, and a
-- 404 from a not-yet-deployed function is harmless.

-- ---------------------------------------------------------------------------
-- 1. One row per GHL message the office was alerted about (the claim).
--    kind = 'sms' for a failed text, 'monitor' for the once-a-day
--    "alerts are not working" email (message_id = 'monitor:YYYY-MM-DD').
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sms_failure_alerts (
  message_id      text PRIMARY KEY,
  kind            text NOT NULL DEFAULT 'sms' CHECK (kind IN ('sms', 'monitor')),
  conversation_id text NOT NULL,
  contact_id      text,
  contact_name    text,
  to_phone        text,
  status          text,
  error_code      text,
  error_text      text,
  source          text,
  body_preview    text,
  sent_at         timestamptz,
  claimed_at      timestamptz NOT NULL DEFAULT now(),
  emailed_at      timestamptz
);

CREATE INDEX IF NOT EXISTS sms_failure_alerts_sent_at_idx ON public.sms_failure_alerts (sent_at DESC);

ALTER TABLE public.sms_failure_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sms_failure_alerts FROM anon, authenticated;
GRANT ALL ON public.sms_failure_alerts TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Every 15 minutes. config.toml crons never run in this project.
-- ---------------------------------------------------------------------------
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'alert-sms-failures') THEN
    PERFORM cron.unschedule('alert-sms-failures');
  END IF;
  PERFORM cron.schedule('alert-sms-failures', '*/15 * * * *', $cmd$SELECT net.http_post(
    url := 'https://vsvsgesgqjtwutadcshi.supabase.co/functions/v1/alert-sms-failures',
    headers := '{"Content-Type": "application/json"}'::jsonb || public._internal_call_headers(),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  ) AS request_id$cmd$);
END
$cron$;
