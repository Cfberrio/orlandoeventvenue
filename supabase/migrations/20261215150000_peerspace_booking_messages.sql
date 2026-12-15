-- ClickUp 1dfqjx6zcmv (Luis 12/14): automatic messages for Peerspace bookings.
-- Idempotent. Apply BEFORE deploying peerspace-booking-messages (the function
-- claims rows here). Until the function exists the cron gets a harmless 404.

-- 1. One row per Peerspace email handled (the claim).
CREATE TABLE IF NOT EXISTS public.peerspace_emails (
  message_id text PRIMARY KEY,               -- Gmail message id
  kind       text NOT NULL CHECK (kind IN ('booked', 'message', 'cancelled', 'unknown_booking', 'bounce')),
  subject    text,
  status     text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'done', 'retry', 'failed')),
  attempts   integer NOT NULL DEFAULT 1,
  detail     text,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  done_at    timestamptz
);

-- 2. One row per Peerspace booking: what was sent and the guest's contact.
--    psNN_claimed_at without psNN_sent_at = a send in doubt; never resent.
CREATE TABLE IF NOT EXISTS public.peerspace_bookings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_message_id text NOT NULL UNIQUE,   -- Gmail id of "X booked your space"
  guest_name         text NOT NULL,
  name_key           text NOT NULL,
  first_name         text NOT NULL,
  activity           text NOT NULL,
  event_date         date NOT NULL,
  start_time         time NOT NULL,
  end_time           time NOT NULL,
  guests             integer,
  payout             numeric(10, 2),
  reply_to           text NOT NULL CHECK (reply_to ~* '^[a-z0-9._-]+@reply\.peerspace\.com$'),
  booked_at          timestamptz NOT NULL,
  ps01_claimed_at    timestamptz,
  ps01_sent_at       timestamptz,
  ps02_claimed_at    timestamptz,
  ps02_sent_at       timestamptz,
  ps03_claimed_at    timestamptz,
  ps03_sent_at       timestamptz,
  send_attempts      integer NOT NULL DEFAULT 0,
  guest_replied_at   timestamptz,
  contact_email      text,
  contact_phone      text,
  booking_id         uuid REFERENCES public.bookings (id) ON DELETE SET NULL,
  cancelled_at       timestamptz,
  last_alert_at      timestamptz,
  last_alert_reason  text,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS peerspace_bookings_one_open_idx
  ON public.peerspace_bookings (name_key, event_date, start_time) WHERE cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS peerspace_bookings_booking_id_idx ON public.peerspace_bookings (booking_id);

ALTER TABLE public.peerspace_emails ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.peerspace_bookings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.peerspace_emails, public.peerspace_bookings FROM anon, authenticated;
GRANT ALL ON public.peerspace_emails, public.peerspace_bookings TO service_role;

-- 3. Every 5 minutes. config.toml crons never run in this project.
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'peerspace-booking-messages') THEN
    PERFORM cron.unschedule('peerspace-booking-messages');
  END IF;
  PERFORM cron.schedule('peerspace-booking-messages', '*/5 * * * *', $cmd$SELECT net.http_post(
    url := 'https://vsvsgesgqjtwutadcshi.supabase.co/functions/v1/peerspace-booking-messages',
    headers := '{"Content-Type": "application/json"}'::jsonb || public._internal_call_headers(),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  ) AS request_id$cmd$);
END
$cron$;
