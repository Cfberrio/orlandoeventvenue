-- OEV Ops push notifications (phase 5b — 2026-11-30/12-01). Additive only:
-- new tables, functions, one trigger and two cron jobs. No existing table,
-- policy or row changes.
--
-- What is pushed (decided in phase 0, decision brief 2026-11-30):
--   admin: "New booking — deposit paid", "Balance paid", tomorrow's events (9 AM Orlando)
--   staff: their event tomorrow (9 AM Orlando)
-- The lock screen is public: titles and bodies carry no client name, no
-- amount, no phone or email. The tap opens the booking inside the app.
--
-- Flow (OEV outbox pattern, same as staff_notifications / send-staff-notices):
--   triggers and the cron INSERT into push_outbox (ON CONFLICT dedupe_key DO
--   NOTHING) and kick send-push with a secretless net.http_post. send-push
--   claims rows atomically (claim_push_outbox, FOR UPDATE SKIP LOCKED), sends to
--   every active device of the user over APNs and records the result. A failed
--   kick or a failed push can never fail the booking update: every enqueue is
--   wrapped in EXCEPTION WHEN OTHERS.

-- 1. Device registry (copied from DR 20261001200000_message_push.sql).
CREATE TABLE IF NOT EXISTS public.push_device (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  app_id text NOT NULL CHECK (app_id ~ '^[a-z0-9_-]{1,32}$'),
  platform text NOT NULL CHECK (platform IN ('ios')),
  push_token text NOT NULL CHECK (length(push_token) BETWEEN 8 AND 4096),
  -- APNs has two endpoints and a token only works on the one it was issued
  -- for: Xcode installs are 'development', TestFlight/App Store 'production'.
  environment text NOT NULL CHECK (environment IN ('development', 'production')),
  active boolean NOT NULL DEFAULT true,
  -- 'logout', 'replaced', or 'apns:<reason>' when Apple rejected the token.
  deactivated_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (app_id, platform, push_token)
);
CREATE INDEX IF NOT EXISTS push_device_user_active_idx ON public.push_device (user_id) WHERE active;
ALTER TABLE public.push_device ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS push_device_select_own ON public.push_device;
CREATE POLICY push_device_select_own ON public.push_device
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());
REVOKE ALL ON public.push_device FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.push_device TO authenticated;
GRANT ALL ON public.push_device TO service_role;

CREATE OR REPLACE FUNCTION public.register_push_device(
  p_app_id text, p_platform text, p_token text, p_environment text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  -- A token belongs to one phone: when someone else signs in on it, the row
  -- moves to them instead of piling up duplicates.
  INSERT INTO public.push_device (user_id, app_id, platform, push_token, environment)
  VALUES (auth.uid(), p_app_id, p_platform, p_token, p_environment)
  ON CONFLICT (app_id, platform, push_token) DO UPDATE
    SET user_id = auth.uid(),
        environment = excluded.environment,
        active = true,
        deactivated_reason = NULL,
        updated_at = now(),
        last_seen_at = now();
END;
$function$;

CREATE OR REPLACE FUNCTION public.unregister_push_device(
  p_app_id text, p_platform text, p_token text, p_reason text DEFAULT 'logout')
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_count integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  UPDATE public.push_device
     SET active = false,
         deactivated_reason = CASE WHEN p_reason IN ('logout', 'replaced') THEN p_reason ELSE 'logout' END,
         updated_at = now()
   WHERE app_id = p_app_id
     AND platform = p_platform
     AND push_token = p_token
     AND user_id = auth.uid()
     AND active;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count > 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.register_push_device(text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.unregister_push_device(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_push_device(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.unregister_push_device(text, text, text, text) TO authenticated;

-- 2. Outbox. Service role only (RLS on, no policies).
CREATE TABLE IF NOT EXISTS public.push_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('booking_deposit_paid', 'booking_balance_paid', 'admin_tomorrow', 'staff_tomorrow')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 240),
  -- In-app route opened by the tap; validated again by the app.
  path text NOT NULL CHECK (path ~ '^/(admin|staff)(/[A-Za-z0-9_-]+)*$'),
  dedupe_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'partial', 'failed', 'no_devices')),
  attempts integer NOT NULL DEFAULT 0,
  devices_attempted integer NOT NULL DEFAULT 0,
  devices_ok integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS push_outbox_status_created_idx ON public.push_outbox (status, created_at);
ALTER TABLE public.push_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_outbox FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.push_outbox TO service_role;

-- Atomic claim: two kicks at once never send the same row twice. A row stuck
-- in 'sending' (function died mid-run) is retried after 10 minutes; a failed
-- one (APNs or secrets problem) up to 3 attempts, 30 minutes apart; the
-- 10-minute sweep (section 5) provides the wake-up. A push older than a day is
-- stale and never retried. If the function dies after APNs accepted a push
-- but before recording it, that row is sent again on reclaim: acceptable for
-- a reminder, and the reason claims expire instead of staying 'sending'.
CREATE OR REPLACE FUNCTION public.claim_push_outbox(p_limit integer DEFAULT 50)
 RETURNS SETOF public.push_outbox
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
BEGIN
  PERFORM public._assert_admin_or_service();
  RETURN QUERY
  UPDATE public.push_outbox o
     SET status = 'sending', claimed_at = now(), attempts = o.attempts + 1
   WHERE o.id IN (
     SELECT q.id FROM public.push_outbox q
      WHERE q.created_at > now() - interval '1 day'
        AND (q.status = 'pending'
          OR (q.status = 'sending' AND q.claimed_at < now() - interval '10 minutes' AND q.attempts < 5)
          OR (q.status = 'failed' AND q.attempts < 3 AND q.claimed_at < now() - interval '30 minutes'))
      ORDER BY q.created_at
      LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 100))
      FOR UPDATE SKIP LOCKED)
  RETURNING o.*;
END;
$function$;
REVOKE ALL ON FUNCTION public.claim_push_outbox(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_push_outbox(integer) TO service_role;

-- Wake send-push. No secret: a stranger calling send-push can only make it
-- process the queue sooner, never inject a message.
CREATE OR REPLACE FUNCTION public._kick_push()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
BEGIN
  BEGIN
    PERFORM net.http_post(
      url := 'https://vsvsgesgqjtwutadcshi.supabase.co/functions/v1/send-push',
      headers := jsonb_build_object('Content-Type', 'application/json'),
      body := jsonb_build_object('source', 'db')
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'push kick failed: %', SQLERRM;
  END;
END;
$function$;
REVOKE ALL ON FUNCTION public._kick_push() FROM PUBLIC, anon, authenticated;

-- Queue one push. Never raises: a push problem must not roll back the caller.
CREATE OR REPLACE FUNCTION public._queue_push(
  p_user_id uuid, p_kind text, p_title text, p_body text, p_path text, p_dedupe_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;
  BEGIN
    INSERT INTO public.push_outbox (user_id, kind, title, body, path, dedupe_key)
    VALUES (p_user_id, p_kind, p_title, p_body, p_path, p_dedupe_key)
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id INTO v_id;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'push not queued (%): %', p_kind, SQLERRM;
    RETURN false;
  END;
  RETURN v_id IS NOT NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public._queue_push(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;

-- 3. Admin: a booking got paid. pending -> deposit_paid / fully_paid is a new
--    paid booking; deposit_paid -> fully_paid is the balance. The admin who
--    recorded a payment by hand (auth.uid()) is not told about their own action.
CREATE OR REPLACE FUNCTION public.tg_booking_payment_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
DECLARE
  v_kind text;
  v_title text;
  v_body text;
  v_admin uuid;
  v_queued boolean := false;
BEGIN
  BEGIN
    IF NEW.payment_status IS NOT DISTINCT FROM OLD.payment_status THEN
      RETURN NULL;
    END IF;
    IF COALESCE(OLD.payment_status::text, 'pending') = 'pending'
       AND NEW.payment_status::text IN ('deposit_paid', 'fully_paid') THEN
      v_kind := 'booking_deposit_paid';
      v_title := 'New booking — deposit paid';
    ELSIF OLD.payment_status::text = 'deposit_paid' AND NEW.payment_status::text = 'fully_paid' THEN
      v_kind := 'booking_balance_paid';
      v_title := 'Balance paid';
    ELSE
      RETURN NULL;
    END IF;
    -- Date only. Not the reservation number: /accesscode turns it into the
    -- client's contact details and the door code, and the lock screen is public.
    v_body := 'Event on ' || to_char(NEW.event_date, 'Dy, Mon FMDD') || '. Tap to open.';

    FOR v_admin IN
      SELECT DISTINCT ur.user_id FROM public.user_roles ur
       WHERE ur.role = 'admin' AND ur.user_id IS DISTINCT FROM auth.uid()
    LOOP
      v_queued := public._queue_push(
        v_admin, v_kind, v_title, v_body, '/admin/bookings/' || NEW.id::text,
        v_kind || ':' || NEW.id::text || ':' || v_admin::text) OR v_queued;
    END LOOP;
    IF v_queued THEN
      PERFORM public._kick_push();
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'booking payment push failed: %', SQLERRM;
  END;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_booking_payment_push() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS booking_payment_push ON public.bookings;
CREATE TRIGGER booking_payment_push
  AFTER UPDATE OF payment_status ON public.bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_booking_payment_push();

-- 4. 9 AM Orlando: tomorrow's events. The cron fires at 13:00 and 14:00 UTC
--    (9 AM in EDT and EST); only the run that lands on 9 AM Orlando queues.
--    dedupe keys carry the date, so a second run the same day sends nothing.
CREATE OR REPLACE FUNCTION public.queue_tomorrow_push(p_force boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
DECLARE
  v_now timestamp := now() AT TIME ZONE 'America/New_York';
  v_tomorrow date := (now() AT TIME ZONE 'America/New_York')::date + 1;
  v_count integer := 0;
  v_events integer;
  v_first time;
  v_admin uuid;
  r record;
BEGIN
  PERFORM public._assert_admin_or_service();
  IF NOT p_force AND extract(hour FROM v_now) <> 9 THEN
    RETURN 0;
  END IF;

  -- Real bookings only (an abandoned checkout is a lead, not an event): same
  -- rule as the reports, payment_status NOT IN ('pending','failed','refunded').
  SELECT count(*), min(b.start_time) INTO v_events, v_first
    FROM public.bookings b
   WHERE b.event_date = v_tomorrow
     AND b.lifecycle_status <> 'cancelled'
     AND b.status::text NOT IN ('cancelled', 'declined')
     AND b.payment_status::text NOT IN ('pending', 'failed', 'refunded');

  IF v_events > 0 THEN
    FOR v_admin IN SELECT DISTINCT ur.user_id FROM public.user_roles ur WHERE ur.role = 'admin' LOOP
      IF public._queue_push(
           v_admin, 'admin_tomorrow',
           CASE WHEN v_events = 1 THEN '1 event tomorrow' ELSE v_events || ' events tomorrow' END,
           COALESCE('First one starts at ' || to_char(v_first, 'FMHH12:MI AM') || '.', 'Tap to see the schedule.'),
           '/admin/pipeline',
           'admin_tomorrow:' || v_tomorrow::text || ':' || v_admin::text) THEN
        v_count := v_count + 1;
      END IF;
    END LOOP;
  END IF;

  -- Staff: one push per booking they work tomorrow (same "is work" rule as
  -- get_staff_bookings: not cancelled, not declined; booking not cancelled).
  FOR r IN
    SELECT DISTINCT ON (sm.user_id, b.id)
           sm.user_id, b.id AS booking_id,
           (a.assignment_role = 'Custodial') AS cleaning,
           COALESCE(a.scheduled_start_time, b.start_time) AS starts,
           b.end_time AS ends,
           -- The event type code only, never event_type_other (free text a
           -- client typed, which can name people).
           CASE WHEN b.event_type IS NULL OR b.event_type = 'other' THEN 'Event'
                ELSE initcap(replace(b.event_type, '_', ' ')) END AS event_label
      FROM public.booking_staff_assignments a
      JOIN public.staff_members sm ON sm.id = a.staff_id AND sm.is_active AND sm.user_id IS NOT NULL
      JOIN public.bookings b ON b.id = a.booking_id
     WHERE b.event_date = v_tomorrow
       AND b.lifecycle_status <> 'cancelled'
       AND b.status::text NOT IN ('cancelled', 'declined')
       AND b.payment_status::text NOT IN ('pending', 'failed', 'refunded')
       AND COALESCE(a.status, 'assigned') <> 'cancelled'
       AND a.response_status IS DISTINCT FROM 'rejected'
     ORDER BY sm.user_id, b.id, a.created_at
  LOOP
    IF public._queue_push(
         r.user_id, 'staff_tomorrow',
         CASE WHEN r.cleaning THEN 'Cleaning tomorrow' ELSE 'You''re working tomorrow' END,
         CASE WHEN r.cleaning
              THEN r.event_label || COALESCE(' ends at ' || to_char(r.ends, 'FMHH12:MI AM'), ' tomorrow') || '. Tap for the details.'
              ELSE r.event_label || COALESCE(' · starts at ' || to_char(r.starts, 'FMHH12:MI AM'), ' tomorrow') || '. Tap for the details.'
         END,
         '/staff/bookings/' || r.booking_id::text,
         'staff_tomorrow:' || v_tomorrow::text || ':' || r.booking_id::text || ':' || r.user_id::text) THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;

  IF v_count > 0 THEN
    PERFORM public._kick_push();
  END IF;
  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.queue_tomorrow_push(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_tomorrow_push(boolean) TO service_role;

-- 5. Sweep: retries need a wake-up. Every 10 minutes, kick send-push only if
--    a row is waiting (pending, stuck in 'sending', or failed and due again).
CREATE OR REPLACE FUNCTION public.sweep_push_outbox()
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
BEGIN
  PERFORM public._assert_admin_or_service();
  IF EXISTS (
    SELECT 1 FROM public.push_outbox q
     WHERE q.created_at > now() - interval '1 day'
       AND (q.status = 'pending'
         OR (q.status = 'sending' AND q.claimed_at < now() - interval '10 minutes' AND q.attempts < 5)
         OR (q.status = 'failed' AND q.attempts < 3 AND q.claimed_at < now() - interval '30 minutes'))
  ) THEN
    PERFORM public._kick_push();
    RETURN true;
  END IF;
  RETURN false;
END;
$function$;
REVOKE ALL ON FUNCTION public.sweep_push_outbox() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sweep_push_outbox() TO service_role;

DO $$
BEGIN
  PERFORM cron.unschedule('ops-push-sweep-10min')
   WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ops-push-sweep-10min');
  PERFORM cron.schedule('ops-push-sweep-10min', '*/10 * * * *', 'SELECT public.sweep_push_outbox();');
  PERFORM cron.unschedule('ops-push-tomorrow-9am-orlando')
   WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ops-push-tomorrow-9am-orlando');
  PERFORM cron.schedule('ops-push-tomorrow-9am-orlando', '0 13,14 * * *', 'SELECT public.queue_tomorrow_push();');
END;
$$;
