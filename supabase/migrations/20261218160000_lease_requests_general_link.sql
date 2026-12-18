-- ClickUp 1dfqjx70y2r (holiday / special hours, Luis 2026-12-18) and
-- 1dfqjx70rt4 (Luis's "next round", same day): one request link for every
-- lessee instead of one link per tenant.
--
--   * One general link. The lessee picks who they are (D&R, FCG, and anyone
--     added later), then what they need: closed that day, different hours,
--     extra hours, or a social (only lessees whose lease allows socials).
--   * Holiday / special hours ask for 30 days' notice. A shorter notice is
--     still accepted and flagged short_notice so Luis decides.
--   * Socials no longer require 14 days. Shorter than 14 days is flagged.
--   * A request is only a request. Nothing on any calendar changes until Luis
--     approves it:
--       closed  -> the lessee's regular hours on those days are removed (kept in
--                  released_blocks so a cancel can put them back);
--       change  -> the regular hours that day are replaced by the new hours;
--       extra   -> the new hours are blocked, the regular hours stay.
--   * Every rule returns a code so the page can answer in English or Spanish.
--     The old text functions stay (same wording, built from the codes) for the
--     old lease_social_request entry point.
-- Idempotent.

-- 1. Who may request socials ----------------------------------------------------
DO $socials$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'lease_tenants' AND column_name = 'allows_socials') THEN
    ALTER TABLE public.lease_tenants ADD COLUMN allows_socials boolean NOT NULL DEFAULT false;
    -- Only D&R hosts socials today. Set once, when the column is created.
    UPDATE public.lease_tenants SET allows_socials = true WHERE legal_name = 'DELIA & RAUL, LLC';
  END IF;
END $socials$;

ALTER TABLE public.lease_social_requests
  ADD COLUMN IF NOT EXISTS short_notice boolean NOT NULL DEFAULT false;

-- 2. The general link: a link row with no tenant --------------------------------
ALTER TABLE public.lease_social_links ALTER COLUMN tenant_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS lease_social_links_one_general
  ON public.lease_social_links ((true)) WHERE active AND tenant_id IS NULL;

CREATE OR REPLACE FUNCTION public.rotate_general_lease_link(p_token_hash text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can make the lessee request link';
  END IF;
  UPDATE public.lease_social_links SET active = false, revoked_at = now()
   WHERE tenant_id IS NULL AND active;
  INSERT INTO public.lease_social_links (tenant_id, token_hash, created_by)
  VALUES (NULL, p_token_hash, auth.uid()) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.rotate_general_lease_link(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rotate_general_lease_link(text) TO authenticated;

-- 3. Holiday / special hours requests --------------------------------------------
CREATE TABLE IF NOT EXISTS public.lease_hours_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.lease_tenants(id) ON DELETE CASCADE,
  lease_id uuid REFERENCES public.leases(id) ON DELETE SET NULL,
  link_id uuid REFERENCES public.lease_social_links(id) ON DELETE SET NULL,
  kind text NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  start_time time,
  end_time time,
  ends_next_day boolean NOT NULL DEFAULT false,
  reason text,
  contact_name text NOT NULL,
  contact_phone text,
  short_notice boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending',
  released_blocks jsonb NOT NULL DEFAULT '[]'::jsonb,
  decided_at timestamptz,
  decided_by uuid,
  decision_note text,
  decision_email_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lease_hours_requests_kind_check CHECK (kind IN ('closed', 'change', 'extra')),
  CONSTRAINT lease_hours_requests_status_check CHECK (status IN ('pending', 'approved', 'declined', 'cancelled')),
  CONSTRAINT lease_hours_requests_dates_check CHECK (end_date >= start_date AND end_date <= start_date + 62),
  CONSTRAINT lease_hours_requests_shape_check CHECK (
    (kind = 'closed' AND start_time IS NULL AND end_time IS NULL AND NOT ends_next_day)
    OR (kind <> 'closed' AND start_time IS NOT NULL AND end_time IS NOT NULL AND end_date = start_date)
  ),
  CONSTRAINT lease_hours_requests_text_check CHECK (
    length(btrim(contact_name)) BETWEEN 1 AND 120
    AND (contact_phone IS NULL OR length(contact_phone) <= 40)
    AND (reason IS NULL OR length(reason) <= 1000)
  )
);
CREATE INDEX IF NOT EXISTS lease_hours_requests_tenant_idx
  ON public.lease_hours_requests(tenant_id, start_date);

ALTER TABLE public.availability_blocks
  ADD COLUMN IF NOT EXISTS lease_hours_request_id uuid
  REFERENCES public.lease_hours_requests(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS availability_blocks_hours_idx
  ON public.availability_blocks(lease_hours_request_id) WHERE lease_hours_request_id IS NOT NULL;

ALTER TABLE public.lease_hours_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_hours_requests FROM anon;
DROP POLICY IF EXISTS "Admins read lease hours requests" ON public.lease_hours_requests;
CREATE POLICY "Admins read lease hours requests" ON public.lease_hours_requests
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
-- decision_email_sent_at is claimed by the decision email function (service role).

-- 4. One conflict rule, two ways to read it ---------------------------------------
-- 'closed' | 'booked' | 'taken' | NULL for [p_start, p_end) on p_day; p_end NULL
-- means until midnight. Same logic as before; the tenant's own lease hours are
-- never a conflict for that tenant.
CREATE OR REPLACE FUNCTION public._lease_day_conflict_kind(
  p_tenant uuid, p_day date, p_start time, p_end time, p_ignore_request uuid DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_end time := COALESCE(p_end, '23:59:59'::time);
BEGIN
  IF EXISTS (SELECT 1 FROM public.blackout_dates bd WHERE p_day BETWEEN bd.start_date AND bd.end_date) THEN
    RETURN 'closed';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bookings b
     WHERE b.event_date = p_day
       AND b.status NOT IN ('cancelled', 'declined')
       AND b.payment_status NOT IN ('failed', 'refunded')
       AND COALESCE(b.lifecycle_status, '') <> 'cancelled'
       AND (b.booking_type = 'daily' OR b.start_time IS NULL OR b.end_time IS NULL
            OR (b.start_time < v_end AND (b.end_time > p_start OR b.end_time <= b.start_time)))
  ) OR EXISTS (
    SELECT 1 FROM public.bookings b
     WHERE b.event_date = p_day - 1
       AND b.status NOT IN ('cancelled', 'declined')
       AND b.payment_status NOT IN ('failed', 'refunded')
       AND COALESCE(b.lifecycle_status, '') <> 'cancelled'
       AND b.booking_type <> 'daily'
       AND b.start_time IS NOT NULL AND b.end_time IS NOT NULL
       AND b.end_time <= b.start_time
       AND b.end_time > p_start
  ) THEN
    RETURN 'booked';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.availability_blocks ab
     WHERE p_day BETWEEN ab.start_date AND ab.end_date
       AND NOT (ab.lease_tenant_id = p_tenant AND ab.lease_social_request_id IS NULL)
       AND (p_ignore_request IS NULL OR ab.lease_social_request_id IS DISTINCT FROM p_ignore_request)
       AND (ab.booking_id IS NULL OR EXISTS (
            SELECT 1 FROM public.bookings ob WHERE ob.id = ab.booking_id
               AND ob.status NOT IN ('cancelled', 'declined')
               AND COALESCE(ob.lifecycle_status, '') <> 'cancelled'))
       AND (ab.block_type = 'daily' OR ab.start_time IS NULL OR ab.end_time IS NULL
            OR (ab.start_time < v_end AND ab.end_time > p_start))
  ) THEN
    RETURN 'taken';
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public._lease_social_day_conflict(
  p_tenant uuid, p_day date, p_start time, p_end time, p_ignore_request uuid DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_kind text := public._lease_day_conflict_kind(p_tenant, p_day, p_start, p_end, p_ignore_request);
  v_label text := to_char(p_day, 'FMDay, FMMonth FMDD');
BEGIN
  RETURN CASE v_kind
    WHEN 'closed' THEN format('The venue is closed on %s.', v_label)
    WHEN 'booked' THEN format('Those hours are already booked on %s. Please pick another time or date.', v_label)
    WHEN 'taken'  THEN format('Those hours are already taken on %s. Please pick another time or date.', v_label)
    ELSE NULL END;
END;
$$;

-- Hours [p_start, p_end) that may run past midnight. Returns a code object or NULL.
CREATE OR REPLACE FUNCTION public._lease_span_conflict(
  p_tenant uuid, p_date date, p_start time, p_end time, p_ignore_request uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_next boolean := p_end <= p_start;
  v_kind text;
BEGIN
  v_kind := public._lease_day_conflict_kind(p_tenant, p_date, p_start, CASE WHEN v_next THEN NULL ELSE p_end END, p_ignore_request);
  IF v_kind IS NOT NULL THEN
    RETURN jsonb_build_object('code', v_kind, 'date', p_date);
  END IF;
  IF v_next AND p_end > '00:00'::time THEN
    v_kind := public._lease_day_conflict_kind(p_tenant, p_date + 1, '00:00'::time, p_end, p_ignore_request);
    IF v_kind IS NOT NULL THEN
      RETURN jsonb_build_object('code', v_kind, 'date', p_date + 1);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

-- 5. Social rules as codes (14 days is now a flag, not a refusal) -----------------
CREATE OR REPLACE FUNCTION public._lease_today()
RETURNS date LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT (now() AT TIME ZONE 'America/New_York')::date;
$$;

-- Earliest date the old social page offers: tomorrow (was 14 days).
CREATE OR REPLACE FUNCTION public._lease_social_earliest_date()
RETURNS date LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT public._lease_today() + 1;
$$;

CREATE OR REPLACE FUNCTION public._lease_social_rule_code(
  p_tenant uuid, p_date date, p_start time, p_end time, p_ignore_request uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_today date := public._lease_today();
  v_next boolean;
  v_minutes integer;
BEGIN
  IF p_date IS NULL OR p_start IS NULL OR p_end IS NULL THEN
    RETURN jsonb_build_object('code', 'missing_fields');
  END IF;
  IF NOT COALESCE((SELECT t.allows_socials FROM public.lease_tenants t WHERE t.id = p_tenant), false) THEN
    RETURN jsonb_build_object('code', 'socials_not_allowed');
  END IF;
  IF p_date <= v_today THEN
    RETURN jsonb_build_object('code', 'past_date', 'earliest', v_today + 1);
  END IF;
  IF p_date > v_today + 365 THEN
    RETURN jsonb_build_object('code', 'too_far');
  END IF;
  IF p_start < '09:00'::time THEN
    RETURN jsonb_build_object('code', 'social_start_before_9');
  END IF;
  v_next := p_end <= p_start;
  IF v_next AND p_end > '04:00'::time THEN
    RETURN jsonb_build_object('code', 'past_midnight_end');
  END IF;
  v_minutes := (extract(epoch FROM (p_end - p_start))::integer / 60 + CASE WHEN v_next THEN 1440 ELSE 0 END);
  IF v_minutes < 60 THEN
    RETURN jsonb_build_object('code', 'too_short', 'minutes', 60);
  END IF;
  IF v_minutes > 600 THEN
    RETURN jsonb_build_object('code', 'too_long', 'hours', 10);
  END IF;
  IF extract(dow FROM p_date) = 0 AND p_start < '19:00'::time THEN
    RETURN jsonb_build_object('code', 'sunday_before_7');
  END IF;
  IF extract(dow FROM p_date) = 4 AND extract(day FROM p_date) BETWEEN 15 AND 21
     AND p_start < '21:00'::time AND (v_next OR p_end > '19:00'::time) THEN
    RETURN jsonb_build_object('code', 'third_thursday');
  END IF;
  RETURN public._lease_span_conflict(p_tenant, p_date, p_start, p_end, p_ignore_request);
END;
$$;

-- The old text entry point, now built from the codes.
CREATE OR REPLACE FUNCTION public._lease_social_rule_check(
  p_tenant uuid, p_date date, p_start time, p_end time, p_ignore_request uuid DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v jsonb := public._lease_social_rule_code(p_tenant, p_date, p_start, p_end, p_ignore_request);
  v_label text;
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  v_label := CASE WHEN v ? 'date' THEN to_char((v->>'date')::date, 'FMDay, FMMonth FMDD') END;
  RETURN CASE v->>'code'
    WHEN 'missing_fields' THEN 'Please pick a date, a start time and an end time.'
    WHEN 'socials_not_allowed' THEN 'Socials are not part of this lease.'
    WHEN 'past_date' THEN 'Pick a date after today.'
    WHEN 'too_far' THEN 'That date is more than a year away. Please request it closer to the date.'
    WHEN 'social_start_before_9' THEN 'A social starts between 9:00 AM and midnight. Pick the evening it begins on.'
    WHEN 'past_midnight_end' THEN 'A social that runs past midnight must end by 4:00 AM.'
    WHEN 'too_short' THEN 'A social must be at least 1 hour long.'
    WHEN 'too_long' THEN 'A social can be at most 10 hours long, setup and cleanup included.'
    WHEN 'sunday_before_7' THEN 'On Sundays the earliest start is 7:00 PM because of church programming.'
    WHEN 'third_thursday' THEN 'The third Thursday of every month is reserved from 7:00 PM to 9:00 PM for the Global Ministries meeting. Please start at 9:00 PM or later, or end by 7:00 PM.'
    WHEN 'closed' THEN format('The venue is closed on %s.', v_label)
    WHEN 'booked' THEN format('Those hours are already booked on %s. Please pick another time or date.', v_label)
    WHEN 'taken'  THEN format('Those hours are already taken on %s. Please pick another time or date.', v_label)
    ELSE 'That time is not available.' END;
END;
$$;

-- 6. A lessee's regular hours ------------------------------------------------------
-- The lease blocks of every session that STARTS between p_from and p_to. A night
-- that runs past midnight is two rows (until 23:59, then 00:00 the next day); the
-- 00:00 row belongs to the night before, so it goes with that night.
CREATE OR REPLACE FUNCTION public._lease_regular_blocks(p_tenant uuid, p_from date, p_to date)
RETURNS SETOF public.availability_blocks
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH own AS (
    SELECT ab.* FROM public.availability_blocks ab
     WHERE ab.lease_tenant_id = p_tenant
       AND ab.lease_social_request_id IS NULL
       AND ab.lease_hours_request_id IS NULL
       AND ab.booking_id IS NULL
       AND ab.start_date = ab.end_date
       AND ab.start_date BETWEEN p_from - 1 AND p_to + 1
  ), starts AS (
    SELECT o.* FROM own o
     WHERE o.start_date BETWEEN p_from AND p_to
       AND NOT (o.start_time IS NOT DISTINCT FROM '00:00'::time
                AND EXISTS (SELECT 1 FROM own p WHERE p.start_date = o.start_date - 1 AND p.end_time >= '23:59'::time))
  )
  SELECT * FROM starts
  UNION
  SELECT c.* FROM own c
    JOIN starts s ON c.start_date = s.start_date + 1
                 AND c.start_time = '00:00'::time
                 AND s.end_time >= '23:59'::time;
$$;

-- What the page shows: one line per session, e.g. Thu Dec 24, 17:00 to 04:00.
CREATE OR REPLACE FUNCTION public._lease_regular_hours(p_tenant uuid, p_from date, p_to date)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH b AS (SELECT * FROM public._lease_regular_blocks(p_tenant, p_from, p_to))
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'date', s.start_date,
           'start', to_char(s.start_time, 'HH24:MI'),
           'end', to_char(COALESCE(c.end_time, s.end_time), 'HH24:MI'),
           'all_day', s.start_time IS NULL OR s.block_type = 'daily'
         ) ORDER BY s.start_date, s.start_time), '[]'::jsonb)
    FROM b s
    LEFT JOIN b c ON c.start_date = s.start_date + 1 AND c.start_time = '00:00'::time AND s.end_time >= '23:59'::time
   WHERE s.start_date BETWEEN p_from AND p_to
     AND NOT (s.start_time IS NOT DISTINCT FROM '00:00'::time
              AND EXISTS (SELECT 1 FROM b p WHERE p.start_date = s.start_date - 1 AND p.end_time >= '23:59'::time));
$$;

-- 7. Holiday / special hours rules -------------------------------------------------
CREATE OR REPLACE FUNCTION public._lease_hours_rule_code(
  p_tenant uuid, p_kind text, p_from date, p_to date, p_start time, p_end time, p_ignore_request uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_today date := public._lease_today();
  v_next boolean;
  v_minutes integer;
  v_other public.lease_hours_requests%ROWTYPE;
BEGIN
  IF p_kind NOT IN ('closed', 'change', 'extra') OR p_from IS NULL THEN
    RETURN jsonb_build_object('code', 'missing_fields');
  END IF;
  IF p_from <= v_today THEN
    RETURN jsonb_build_object('code', 'past_date', 'earliest', v_today + 1);
  END IF;
  IF p_from > v_today + 365 THEN
    RETURN jsonb_build_object('code', 'too_far');
  END IF;

  IF p_kind = 'closed' THEN
    IF p_to IS NULL OR p_to < p_from THEN
      RETURN jsonb_build_object('code', 'range_backwards');
    END IF;
    IF p_to > p_from + 62 THEN
      RETURN jsonb_build_object('code', 'range_too_long');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public._lease_regular_blocks(p_tenant, p_from, p_to)) THEN
      RETURN jsonb_build_object('code', 'no_regular_hours', 'from', p_from, 'to', p_to);
    END IF;
  ELSE
    IF p_start IS NULL OR p_end IS NULL THEN
      RETURN jsonb_build_object('code', 'missing_fields');
    END IF;
    v_next := p_end <= p_start;
    IF v_next AND p_end > '04:00'::time THEN
      RETURN jsonb_build_object('code', 'past_midnight_end');
    END IF;
    v_minutes := (extract(epoch FROM (p_end - p_start))::integer / 60 + CASE WHEN v_next THEN 1440 ELSE 0 END);
    IF v_minutes < 30 THEN
      RETURN jsonb_build_object('code', 'too_short', 'minutes', 30);
    END IF;
    IF v_minutes > 960 THEN
      RETURN jsonb_build_object('code', 'too_long', 'hours', 16);
    END IF;
    IF p_kind = 'change' AND NOT EXISTS (SELECT 1 FROM public._lease_regular_blocks(p_tenant, p_from, p_from)) THEN
      RETURN jsonb_build_object('code', 'change_no_regular', 'date', p_from);
    END IF;
  END IF;

  -- One live request per day for closed / changed hours; extra hours may stack
  -- on a day as long as their times do not overlap.
  SELECT r.* INTO v_other FROM public.lease_hours_requests r
   WHERE r.tenant_id = p_tenant
     AND r.status IN ('pending', 'approved')
     AND (p_ignore_request IS NULL OR r.id <> p_ignore_request)
     AND r.start_date <= COALESCE(p_to, p_from) AND r.end_date >= p_from
     AND (
       p_kind <> 'extra' OR r.kind <> 'extra'
       OR tsrange(r.start_date + r.start_time,
                  r.start_date + r.end_time + CASE WHEN r.ends_next_day THEN interval '1 day' ELSE interval '0' END)
          && tsrange(p_from + p_start,
                     p_from + p_end + CASE WHEN p_end <= p_start THEN interval '1 day' ELSE interval '0' END)
     )
   ORDER BY r.start_date
   LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('code', 'own_overlap', 'date', GREATEST(v_other.start_date, p_from));
  END IF;

  IF p_kind <> 'closed' THEN
    RETURN public._lease_span_conflict(p_tenant, p_from, p_start, p_end, NULL);
  END IF;
  RETURN NULL;
END;
$$;

-- 8. The one entry point for the request page (service role, via the edge function)
-- p_input: kind ('social' | 'closed' | 'change' | 'extra'), date, end_date, start,
-- end, event_name, guests, contact_name, contact_phone, notes. The edge function
-- checks shapes first; a value that still fails to cast is a bad request.
CREATE OR REPLACE FUNCTION public.lease_request(
  p_token_hash text,
  p_action text,
  p_tenant uuid DEFAULT NULL,
  p_input jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_link public.lease_social_links%ROWTYPE;
  v_tenant public.lease_tenants%ROWTYPE;
  v_today date := public._lease_today();
  v_kind text;
  v_from date;
  v_to date;
  v_start time;
  v_end time;
  v_guests integer;
  v_reason jsonb;
  v_short boolean;
  v_lease_id uuid;
  v_id uuid;
  v_name text;
  v_contact text;
  v_phone text;
  v_notes text;
  v_tenants jsonb;
  v_requests jsonb;
BEGIN
  SELECT * INTO v_link FROM public.lease_social_links WHERE token_hash = p_token_hash AND active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'state', 'invalid_link');
  END IF;
  IF v_link.tenant_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.lease_tenants t WHERE t.id = v_link.tenant_id AND t.status <> 'former') THEN
    RETURN jsonb_build_object('ok', false, 'state', 'invalid_link');
  END IF;

  IF p_action = 'info' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', t.id, 'name', COALESCE(t.dba, t.legal_name), 'allows_socials', t.allows_socials)
             ORDER BY COALESCE(t.dba, t.legal_name)), '[]'::jsonb)
      INTO v_tenants
      FROM public.lease_tenants t
     WHERE t.status <> 'former'
       AND (v_link.tenant_id IS NULL OR t.id = v_link.tenant_id);

    -- A tenant's own link also lists their upcoming requests. The general link
    -- does not list them. Accepted (Luis wants one link for every lessee): a
    -- holder can still pick any lessee and see that lessee's regular hours in a
    -- check, and send requests in their name. Luis approves every request and
    -- the answer goes to that lessee's own contacts.
    IF v_link.tenant_id IS NOT NULL THEN
      SELECT COALESCE(jsonb_agg(x ORDER BY x->>'date', x->>'start'), '[]'::jsonb) INTO v_requests FROM (
        SELECT jsonb_build_object('id', r.id, 'kind', 'social', 'date', r.event_date, 'end_date', r.event_date,
                 'start', to_char(r.start_time, 'HH24:MI'), 'end', to_char(r.end_time, 'HH24:MI'),
                 'ends_next_day', r.ends_next_day, 'label', r.event_name, 'status', r.status) x
          FROM public.lease_social_requests r
         WHERE r.tenant_id = v_link.tenant_id AND r.event_date >= v_today
        UNION ALL
        SELECT jsonb_build_object('id', h.id, 'kind', h.kind, 'date', h.start_date, 'end_date', h.end_date,
                 'start', to_char(h.start_time, 'HH24:MI'), 'end', to_char(h.end_time, 'HH24:MI'),
                 'ends_next_day', h.ends_next_day, 'label', h.reason, 'status', h.status)
          FROM public.lease_hours_requests h
         WHERE h.tenant_id = v_link.tenant_id AND h.end_date >= v_today
      ) q;
    END IF;

    RETURN jsonb_build_object('ok', true, 'state', 'info',
      'mode', CASE WHEN v_link.tenant_id IS NULL THEN 'general' ELSE 'tenant' END,
      'tenants', v_tenants, 'today', v_today,
      'requests', COALESCE(v_requests, '[]'::jsonb));
  END IF;

  IF p_action NOT IN ('check', 'submit') THEN
    RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
  END IF;

  -- Who is asking: the link's own tenant, or the one picked on the general link.
  IF v_link.tenant_id IS NOT NULL AND p_tenant IS NOT NULL AND p_tenant <> v_link.tenant_id THEN
    RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
  END IF;
  SELECT * INTO v_tenant FROM public.lease_tenants
   WHERE id = COALESCE(v_link.tenant_id, p_tenant) AND status <> 'former';
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'state', 'refused', 'reason', jsonb_build_object('code', 'pick_tenant'));
  END IF;

  BEGIN
    v_kind  := p_input->>'kind';
    v_from  := NULLIF(p_input->>'date', '')::date;
    v_to    := COALESCE(NULLIF(p_input->>'end_date', '')::date, v_from);
    v_start := NULLIF(p_input->>'start', '')::time;
    v_end   := NULLIF(p_input->>'end', '')::time;
    v_guests := NULLIF(p_input->>'guests', '')::integer;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
  END;
  IF v_kind IS NULL OR v_kind NOT IN ('social', 'closed', 'change', 'extra') THEN
    RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
  END IF;
  IF v_kind <> 'closed' THEN v_to := v_from; END IF;

  -- One lessee's requests are serialized (same key as the social link), so two
  -- submits cannot both pass the overlap check.
  PERFORM pg_advisory_xact_lock(hashtext('lease_social_tenant:' || v_tenant.id::text));

  IF v_kind = 'social' THEN
    v_reason := public._lease_social_rule_code(v_tenant.id, v_from, v_start, v_end);
    IF v_reason IS NULL THEN
      SELECT jsonb_build_object('code', 'own_overlap', 'date', r.event_date) INTO v_reason
        FROM public.lease_social_requests r
       WHERE r.tenant_id = v_tenant.id
         AND r.status IN ('pending', 'approved')
         AND tsrange(r.event_date + r.start_time,
                     r.event_date + r.end_time + CASE WHEN r.ends_next_day THEN interval '1 day' ELSE interval '0' END)
          && tsrange(v_from + v_start,
                     v_from + v_end + CASE WHEN v_end <= v_start THEN interval '1 day' ELSE interval '0' END)
       ORDER BY r.event_date LIMIT 1;
    END IF;
    v_short := v_from < v_today + 14;
  ELSE
    v_reason := public._lease_hours_rule_code(v_tenant.id, v_kind, v_from, v_to, v_start, v_end);
    v_short := v_from < v_today + 30;
  END IF;

  IF v_reason IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'state', 'refused', 'reason', v_reason);
  END IF;
  IF p_action = 'check' THEN
    RETURN jsonb_build_object('ok', true, 'state', 'available', 'short_notice', v_short,
      'regular_hours', CASE WHEN v_kind = 'social' THEN '[]'::jsonb
                            ELSE public._lease_regular_hours(v_tenant.id, v_from, v_to) END);
  END IF;

  v_contact := NULLIF(left(btrim(COALESCE(p_input->>'contact_name', '')), 120), '');
  v_phone   := NULLIF(left(btrim(COALESCE(p_input->>'contact_phone', '')), 40), '');
  v_notes   := NULLIF(left(btrim(COALESCE(p_input->>'notes', '')), 1000), '');
  v_name    := NULLIF(left(btrim(COALESCE(p_input->>'event_name', '')), 120), '');
  IF v_contact IS NULL OR (v_kind = 'social' AND v_name IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'state', 'refused', 'reason', jsonb_build_object('code', 'missing_name'));
  END IF;
  IF v_guests IS NOT NULL AND (v_guests < 1 OR v_guests > 500) THEN
    RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
  END IF;

  SELECT l.id INTO v_lease_id FROM public.leases l
   WHERE l.tenant_id = v_tenant.id AND l.status <> 'ended'
   ORDER BY l.term_start DESC NULLS LAST, l.created_at DESC LIMIT 1;

  IF v_kind = 'social' THEN
    INSERT INTO public.lease_social_requests (
      tenant_id, lease_id, link_id, event_date, start_time, end_time, ends_next_day,
      event_name, expected_guests, contact_name, contact_phone, notes, short_notice)
    VALUES (v_tenant.id, v_lease_id, v_link.id, v_from, v_start, v_end, v_end <= v_start,
            v_name, v_guests, v_contact, v_phone, v_notes, v_short)
    RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.lease_hours_requests (
      tenant_id, lease_id, link_id, kind, start_date, end_date, start_time, end_time, ends_next_day,
      reason, contact_name, contact_phone, short_notice)
    VALUES (v_tenant.id, v_lease_id, v_link.id, v_kind, v_from, v_to,
            CASE WHEN v_kind = 'closed' THEN NULL ELSE v_start END,
            CASE WHEN v_kind = 'closed' THEN NULL ELSE v_end END,
            v_kind <> 'closed' AND v_end <= v_start,
            v_notes, v_contact, v_phone, v_short)
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'state', 'submitted', 'request_id', v_id, 'kind', v_kind,
    'tenant_id', v_tenant.id, 'tenant_name', COALESCE(v_tenant.dba, v_tenant.legal_name),
    'short_notice', v_short,
    'regular_hours', CASE WHEN v_kind = 'social' THEN '[]'::jsonb
                          ELSE public._lease_regular_hours(v_tenant.id, v_from, v_to) END);
END;
$$;

-- 9. Luis decides (admin only) -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.decide_lease_hours_request(p_id uuid, p_decision text, p_note text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_r public.lease_hours_requests%ROWTYPE;
  v_name text;
  v_label text;
  v_snapshot jsonb := '[]'::jsonb;
  v_conflict jsonb;
  v_block public.availability_blocks%ROWTYPE;
  v_day date;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can decide an hours request';
  END IF;
  IF p_decision NOT IN ('approved', 'declined', 'cancelled') THEN
    RAISE EXCEPTION 'Unknown decision %', p_decision;
  END IF;
  SELECT * INTO v_r FROM public.lease_hours_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hours request not found'; END IF;

  IF p_decision IN ('approved', 'declined') AND v_r.status <> 'pending' THEN
    RAISE EXCEPTION 'Only a pending request can be %, this one is %', p_decision, v_r.status;
  END IF;
  IF p_decision = 'cancelled' AND v_r.status <> 'approved' THEN
    RAISE EXCEPTION 'Only an approved request can be cancelled, this one is %', v_r.status;
  END IF;

  -- Same day locks as the social approvals, for every day this can touch.
  PERFORM pg_advisory_xact_lock(hashtext('lease_social_tenant:' || v_r.tenant_id::text));
  FOR v_day IN SELECT generate_series(v_r.start_date, v_r.end_date + 1, interval '1 day')::date LOOP
    PERFORM pg_advisory_xact_lock(hashtext('lease_social:' || v_day::text));
  END LOOP;

  SELECT COALESCE(t.dba, t.legal_name) INTO v_name FROM public.lease_tenants t WHERE t.id = v_r.tenant_id;

  IF p_decision = 'approved' THEN
    IF v_r.kind IN ('closed', 'change') THEN
      SELECT COALESCE(jsonb_agg(to_jsonb(b)), '[]'::jsonb) INTO v_snapshot
        FROM public._lease_regular_blocks(v_r.tenant_id, v_r.start_date, v_r.end_date) b;
      DELETE FROM public.availability_blocks
       WHERE id IN (SELECT (e->>'id')::uuid FROM jsonb_array_elements(v_snapshot) e);
    END IF;

    IF v_r.kind IN ('change', 'extra') THEN
      v_conflict := public._lease_span_conflict(v_r.tenant_id, v_r.start_date, v_r.start_time, v_r.end_time, NULL);
      IF v_conflict IS NOT NULL THEN
        RAISE EXCEPTION 'Cannot approve: on % those hours are %. Move that first or decline this request.',
          to_char((v_conflict->>'date')::date, 'FMDay, FMMonth FMDD'),
          CASE v_conflict->>'code' WHEN 'booked' THEN 'already booked'
                                   WHEN 'taken' THEN 'already blocked'
                                   ELSE 'a venue closure (blackout)' END;
      END IF;
      -- availability_blocks is readable by the public site: no reason text here.
      v_label := format('Lease: %s (%s hours, approved)', v_name, CASE WHEN v_r.kind = 'change' THEN 'changed' ELSE 'extra' END);
      INSERT INTO public.availability_blocks (source, block_type, start_date, end_date, start_time, end_time, notes,
                                              lease_tenant_id, lease_hours_request_id)
      VALUES ('system', 'hourly', v_r.start_date, v_r.start_date, v_r.start_time,
              CASE WHEN v_r.ends_next_day THEN '23:59'::time ELSE v_r.end_time END, v_label, v_r.tenant_id, v_r.id);
      IF v_r.ends_next_day AND v_r.end_time > '00:00'::time THEN
        INSERT INTO public.availability_blocks (source, block_type, start_date, end_date, start_time, end_time, notes,
                                                lease_tenant_id, lease_hours_request_id)
        VALUES ('system', 'hourly', v_r.start_date + 1, v_r.start_date + 1, '00:00'::time, v_r.end_time,
                v_label, v_r.tenant_id, v_r.id);
      END IF;
    END IF;

    UPDATE public.lease_hours_requests SET released_blocks = v_snapshot WHERE id = v_r.id;

  ELSIF p_decision = 'cancelled' THEN
    DELETE FROM public.availability_blocks WHERE lease_hours_request_id = v_r.id;
    -- Put the regular hours back, unless someone booked them after they were freed.
    FOR v_block IN SELECT * FROM jsonb_populate_recordset(NULL::public.availability_blocks, v_r.released_blocks) LOOP
      IF v_block.start_time IS NULL OR v_block.block_type = 'daily' THEN
        v_conflict := public._lease_span_conflict(v_r.tenant_id, v_block.start_date, '00:00'::time, '00:00'::time, NULL);
      ELSE
        v_conflict := CASE WHEN public._lease_day_conflict_kind(v_r.tenant_id, v_block.start_date, v_block.start_time,
                                                                 v_block.end_time, NULL) IS NOT NULL
                           THEN jsonb_build_object('date', v_block.start_date) END;
      END IF;
      IF v_conflict IS NOT NULL THEN
        RAISE EXCEPTION 'Cannot cancel: the freed hours on % were booked or blocked since. Move that first, or leave this approved.',
          to_char(v_block.start_date, 'FMDay, FMMonth FMDD');
      END IF;
      INSERT INTO public.availability_blocks SELECT v_block.*;
    END LOOP;
  END IF;

  UPDATE public.lease_hours_requests
     SET status = p_decision, decided_at = now(), decided_by = auth.uid(),
         decision_note = NULLIF(left(btrim(COALESCE(p_note, '')), 500), ''),
         decision_email_sent_at = NULL
   WHERE id = v_r.id;
  RETURN p_decision;
END;
$$;

-- 10. Grants -------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._lease_day_conflict_kind(uuid, date, time, time, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lease_social_day_conflict(uuid, date, time, time, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lease_span_conflict(uuid, date, time, time, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lease_today() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lease_social_earliest_date() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lease_social_rule_code(uuid, date, time, time, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lease_social_rule_check(uuid, date, time, time, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lease_regular_blocks(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lease_regular_hours(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lease_hours_rule_code(uuid, text, date, date, time, time, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lease_request(text, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lease_request(text, text, uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.decide_lease_hours_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_lease_hours_request(uuid, text, text) TO authenticated;
