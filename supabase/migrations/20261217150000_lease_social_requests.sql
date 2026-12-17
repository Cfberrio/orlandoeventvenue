-- ClickUp 1dfqjx70rt4 (Luis, 2026-12-17): a private link a lease tenant (D&R)
-- uses to request a social. The database owns every rule so the page, the edge
-- function and any later caller agree:
--   * at least 14 days ahead (Orlando date), at most 365;
--   * Sundays start at 7:00 PM or later (church programming);
--   * third Thursday of the month: nothing between 7 and 9 PM (Global Ministries);
--   * 1 to 10 hours, ending by 4:00 AM when it runs past midnight;
--   * nothing already booked, blocked or blacked out, except the tenant's own
--     lease hours (a weekday social happens inside D&R's own nights).
-- A request is stored as 'pending' together with availability blocks, so the
-- website stops selling those hours until Luis approves or declines it.
-- Idempotent.

-- 1. Blocks know whose lease they belong to ------------------------------------
ALTER TABLE public.availability_blocks
  ADD COLUMN IF NOT EXISTS lease_tenant_id uuid REFERENCES public.lease_tenants(id) ON DELETE SET NULL;

UPDATE public.availability_blocks ab
   SET lease_tenant_id = t.id
  FROM public.lease_tenants t
 WHERE ab.lease_tenant_id IS NULL
   AND ab.booking_id IS NULL
   AND (
        (t.legal_name = 'DELIA & RAUL, LLC' AND ab.notes LIKE 'Lease: D&R Production%')
     OR (t.legal_name = 'FCG CHURCH INC'    AND ab.notes LIKE 'Lease: FCG Church%')
   );

-- The social rules skip the tenant's own lease nights through this column, so
-- a backfill that found nothing would refuse every weekday social.
DO $chk$
BEGIN
  IF EXISTS (SELECT 1 FROM public.lease_tenants WHERE legal_name = 'DELIA & RAUL, LLC')
     AND NOT EXISTS (SELECT 1 FROM public.availability_blocks ab JOIN public.lease_tenants t ON t.id = ab.lease_tenant_id
                      WHERE t.legal_name = 'DELIA & RAUL, LLC') THEN
    RAISE EXCEPTION 'lease_social: no D&R lease blocks were tagged; check the notes prefix';
  END IF;
END $chk$;

-- 2. Links and requests ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lease_social_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.lease_tenants(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CONSTRAINT lease_social_links_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$')
);
-- One live link per tenant: making a new one revokes the old.
CREATE UNIQUE INDEX IF NOT EXISTS lease_social_links_one_active
  ON public.lease_social_links(tenant_id) WHERE active;

CREATE TABLE IF NOT EXISTS public.lease_social_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.lease_tenants(id) ON DELETE CASCADE,
  lease_id uuid REFERENCES public.leases(id) ON DELETE SET NULL,
  link_id uuid REFERENCES public.lease_social_links(id) ON DELETE SET NULL,
  event_date date NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  ends_next_day boolean NOT NULL DEFAULT false,
  event_name text NOT NULL,
  expected_guests integer,
  contact_name text NOT NULL,
  contact_phone text,
  notes text,
  status text NOT NULL DEFAULT 'pending',
  decided_at timestamptz,
  decided_by uuid,
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lease_social_requests_status_check CHECK (status IN ('pending', 'approved', 'declined', 'cancelled')),
  CONSTRAINT lease_social_requests_guests_check CHECK (expected_guests IS NULL OR expected_guests BETWEEN 1 AND 500),
  CONSTRAINT lease_social_requests_text_check CHECK (
    length(btrim(event_name)) BETWEEN 1 AND 120
    AND length(btrim(contact_name)) BETWEEN 1 AND 120
    AND (contact_phone IS NULL OR length(contact_phone) <= 40)
    AND (notes IS NULL OR length(notes) <= 1000)
  )
);
CREATE INDEX IF NOT EXISTS lease_social_requests_tenant_idx
  ON public.lease_social_requests(tenant_id, event_date);

ALTER TABLE public.availability_blocks
  ADD COLUMN IF NOT EXISTS lease_social_request_id uuid
  REFERENCES public.lease_social_requests(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS availability_blocks_social_idx
  ON public.availability_blocks(lease_social_request_id) WHERE lease_social_request_id IS NOT NULL;

ALTER TABLE public.lease_social_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lease_social_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_social_links, public.lease_social_requests FROM anon;

DROP POLICY IF EXISTS "Admins manage lease social links" ON public.lease_social_links;
CREATE POLICY "Admins manage lease social links" ON public.lease_social_links
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- Admins read requests; every change goes through decide_lease_social_request
-- so blocks and status never drift apart.
DROP POLICY IF EXISTS "Admins read lease social requests" ON public.lease_social_requests;
CREATE POLICY "Admins read lease social requests" ON public.lease_social_requests
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- 3. The rules -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._lease_social_earliest_date()
RETURNS date LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT ((now() AT TIME ZONE 'America/New_York')::date + 14);
$$;

-- Conflicts on one calendar day, [p_start, p_end). p_end NULL = until midnight.
-- Answers never name another guest: the reader is a tenant.
CREATE OR REPLACE FUNCTION public._lease_social_day_conflict(
  p_tenant uuid, p_day date, p_start time, p_end time, p_ignore_request uuid DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_end time := COALESCE(p_end, '23:59:59'::time);
  v_label text := to_char(p_day, 'FMDay, FMMonth FMDD');
BEGIN
  IF EXISTS (SELECT 1 FROM public.blackout_dates bd WHERE p_day BETWEEN bd.start_date AND bd.end_date) THEN
    RETURN format('The venue is closed on %s.', v_label);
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
    -- an hourly booking from the night before that runs past midnight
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
    RETURN format('Those hours are already booked on %s. Please pick another time or date.', v_label);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.availability_blocks ab
     WHERE p_day BETWEEN ab.start_date AND ab.end_date
       -- the tenant's own lease nights are not a conflict for their social
       AND NOT (ab.lease_tenant_id = p_tenant AND ab.lease_social_request_id IS NULL)
       AND (p_ignore_request IS NULL OR ab.lease_social_request_id IS DISTINCT FROM p_ignore_request)
       AND (ab.booking_id IS NULL OR EXISTS (
            SELECT 1 FROM public.bookings ob WHERE ob.id = ab.booking_id
               AND ob.status NOT IN ('cancelled', 'declined')
               AND COALESCE(ob.lifecycle_status, '') <> 'cancelled'))
       AND (ab.block_type = 'daily' OR ab.start_time IS NULL OR ab.end_time IS NULL
            OR (ab.start_time < v_end AND ab.end_time > p_start))
  ) THEN
    RETURN format('Those hours are already taken on %s. Please pick another time or date.', v_label);
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public._lease_social_rule_check(
  p_tenant uuid, p_date date, p_start time, p_end time, p_ignore_request uuid DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_earliest date := public._lease_social_earliest_date();
  v_next boolean;
  v_minutes integer;
  v_reason text;
BEGIN
  IF p_date IS NULL OR p_start IS NULL OR p_end IS NULL THEN
    RETURN 'Please pick a date, a start time and an end time.';
  END IF;
  IF p_date < v_earliest THEN
    RETURN format('Socials must be requested at least 14 days ahead. The earliest date you can request today is %s.',
                  to_char(v_earliest, 'FMDay, FMMonth FMDD, YYYY'));
  END IF;
  IF p_date > v_earliest + 351 THEN
    RETURN 'That date is more than a year away. Please request it closer to the date.';
  END IF;

  IF p_start < '09:00'::time THEN
    RETURN 'A social starts between 9:00 AM and midnight. Pick the evening it begins on.';
  END IF;
  v_next := p_end <= p_start;
  IF v_next AND p_end > '04:00'::time THEN
    RETURN 'A social that runs past midnight must end by 4:00 AM.';
  END IF;
  v_minutes := (extract(epoch FROM (p_end - p_start))::integer / 60 + CASE WHEN v_next THEN 1440 ELSE 0 END);
  IF v_minutes < 60 THEN
    RETURN 'A social must be at least 1 hour long.';
  END IF;
  IF v_minutes > 600 THEN
    RETURN 'A social can be at most 10 hours long, setup and cleanup included.';
  END IF;

  IF extract(dow FROM p_date) = 0 AND p_start < '19:00'::time THEN
    RETURN 'On Sundays the earliest start is 7:00 PM because of church programming.';
  END IF;
  IF extract(dow FROM p_date) = 4 AND extract(day FROM p_date) BETWEEN 15 AND 21
     AND p_start < '21:00'::time AND (v_next OR p_end > '19:00'::time) THEN
    RETURN 'The third Thursday of every month is reserved from 7:00 PM to 9:00 PM for the Global Ministries meeting. Please start at 9:00 PM or later, or end by 7:00 PM.';
  END IF;

  v_reason := public._lease_social_day_conflict(p_tenant, p_date, p_start, CASE WHEN v_next THEN NULL ELSE p_end END, p_ignore_request);
  IF v_reason IS NOT NULL THEN RETURN v_reason; END IF;
  IF v_next AND p_end > '00:00'::time THEN
    v_reason := public._lease_social_day_conflict(p_tenant, p_date + 1, '00:00'::time, p_end, p_ignore_request);
    IF v_reason IS NOT NULL THEN RETURN v_reason; END IF;
  END IF;
  RETURN NULL;
END;
$$;

-- 4. Public entry point (service role only, called by the edge function) --------
CREATE OR REPLACE FUNCTION public.lease_social_request(
  p_token_hash text,
  p_action text,
  p_date date DEFAULT NULL,
  p_start time DEFAULT NULL,
  p_end time DEFAULT NULL,
  p_event_name text DEFAULT NULL,
  p_guests integer DEFAULT NULL,
  p_contact_name text DEFAULT NULL,
  p_contact_phone text DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_link public.lease_social_links%ROWTYPE;
  v_tenant public.lease_tenants%ROWTYPE;
  v_lease_id uuid;
  v_reason text;
  v_next boolean;
  v_id uuid;
  v_label text;
  v_requests jsonb;
BEGIN
  SELECT * INTO v_link FROM public.lease_social_links
   WHERE token_hash = p_token_hash AND active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'state', 'invalid_link');
  END IF;
  SELECT * INTO v_tenant FROM public.lease_tenants WHERE id = v_link.tenant_id;
  IF NOT FOUND OR v_tenant.status = 'former' THEN
    RETURN jsonb_build_object('ok', false, 'state', 'invalid_link');
  END IF;

  IF p_action = 'info' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', r.id, 'event_date', r.event_date, 'start_time', to_char(r.start_time, 'HH24:MI'),
             'end_time', to_char(r.end_time, 'HH24:MI'), 'ends_next_day', r.ends_next_day,
             'event_name', r.event_name, 'status', r.status) ORDER BY r.event_date, r.start_time), '[]'::jsonb)
      INTO v_requests
      FROM public.lease_social_requests r
     WHERE r.tenant_id = v_tenant.id
       AND r.event_date >= (now() AT TIME ZONE 'America/New_York')::date;
    RETURN jsonb_build_object('ok', true, 'state', 'info',
      'tenant_name', COALESCE(v_tenant.dba, v_tenant.legal_name),
      'earliest_date', public._lease_social_earliest_date(),
      'requests', v_requests);
  END IF;

  IF p_action NOT IN ('check', 'submit') THEN
    RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
  END IF;

  -- Serialize every request touching these days so two submits cannot both pass.
  PERFORM pg_advisory_xact_lock(hashtext('lease_social:' || COALESCE(p_date::text, '')));
  PERFORM pg_advisory_xact_lock(hashtext('lease_social:' || COALESCE((p_date + 1)::text, '')));

  v_reason := public._lease_social_rule_check(v_tenant.id, p_date, p_start, p_end);
  IF v_reason IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'state', 'refused', 'reason', v_reason,
                              'earliest_date', public._lease_social_earliest_date());
  END IF;
  IF p_action = 'check' THEN
    RETURN jsonb_build_object('ok', true, 'state', 'available');
  END IF;

  IF p_event_name IS NULL OR length(btrim(p_event_name)) = 0
     OR p_contact_name IS NULL OR length(btrim(p_contact_name)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'state', 'refused', 'reason', 'Please add the event name and a contact name.');
  END IF;

  SELECT l.id INTO v_lease_id FROM public.leases l
   WHERE l.tenant_id = v_tenant.id AND l.status <> 'ended'
   ORDER BY l.term_start DESC NULLS LAST, l.created_at DESC LIMIT 1;

  v_next := p_end <= p_start;
  INSERT INTO public.lease_social_requests (
    tenant_id, lease_id, link_id, event_date, start_time, end_time, ends_next_day,
    event_name, expected_guests, contact_name, contact_phone, notes)
  VALUES (
    v_tenant.id, v_lease_id, v_link.id, p_date, p_start, p_end, v_next,
    left(btrim(p_event_name), 120), p_guests, left(btrim(p_contact_name), 120),
    NULLIF(left(btrim(COALESCE(p_contact_phone, '')), 40), ''),
    NULLIF(left(btrim(COALESCE(p_notes, '')), 1000), ''))
  RETURNING id INTO v_id;

  -- availability_blocks is readable by the public site: no event name here.
  v_label := 'Social PENDING (Luis to approve): D&R / lease tenant';
  INSERT INTO public.availability_blocks (source, block_type, start_date, end_date, start_time, end_time, notes,
                                          lease_tenant_id, lease_social_request_id)
  VALUES ('system', 'hourly', p_date, p_date, p_start,
          CASE WHEN v_next THEN '23:59'::time ELSE p_end END, v_label, v_tenant.id, v_id);
  IF v_next AND p_end > '00:00'::time THEN
    INSERT INTO public.availability_blocks (source, block_type, start_date, end_date, start_time, end_time, notes,
                                            lease_tenant_id, lease_social_request_id)
    VALUES ('system', 'hourly', p_date + 1, p_date + 1, '00:00'::time, p_end, v_label, v_tenant.id, v_id);
  END IF;

  RETURN jsonb_build_object('ok', true, 'state', 'submitted', 'request_id', v_id,
                            'tenant_id', v_tenant.id,
                            'tenant_name', COALESCE(v_tenant.dba, v_tenant.legal_name));
END;
$$;

-- 5. Luis decides (admin only) ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.decide_lease_social_request(p_id uuid, p_decision text, p_note text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_r public.lease_social_requests%ROWTYPE;
  v_name text;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can decide a social request';
  END IF;
  IF p_decision NOT IN ('approved', 'declined', 'cancelled') THEN
    RAISE EXCEPTION 'Unknown decision %', p_decision;
  END IF;
  SELECT * INTO v_r FROM public.lease_social_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Social request not found'; END IF;

  IF p_decision = 'approved' AND v_r.status <> 'pending' THEN
    RAISE EXCEPTION 'Only a pending request can be approved (this one is %)', v_r.status;
  END IF;
  IF p_decision IN ('declined', 'cancelled') AND v_r.status NOT IN ('pending', 'approved') THEN
    RAISE EXCEPTION 'This request is already %', v_r.status;
  END IF;

  IF p_decision = 'approved' THEN
    -- The website does not take the social lock, so re-check before approving.
    PERFORM pg_advisory_xact_lock(hashtext('lease_social:' || v_r.event_date::text));
    PERFORM pg_advisory_xact_lock(hashtext('lease_social:' || (v_r.event_date + 1)::text));
    v_name := public._lease_social_day_conflict(v_r.tenant_id, v_r.event_date, v_r.start_time,
                CASE WHEN v_r.ends_next_day THEN NULL ELSE v_r.end_time END, v_r.id);
    IF v_name IS NULL AND v_r.ends_next_day AND v_r.end_time > '00:00'::time THEN
      v_name := public._lease_social_day_conflict(v_r.tenant_id, v_r.event_date + 1, '00:00'::time, v_r.end_time, v_r.id);
    END IF;
    IF v_name IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot approve: %', v_name;
    END IF;
    UPDATE public.availability_blocks
       SET notes = 'Social APPROVED: D&R / lease tenant'
     WHERE lease_social_request_id = v_r.id;
  ELSE
    DELETE FROM public.availability_blocks WHERE lease_social_request_id = v_r.id;
  END IF;

  UPDATE public.lease_social_requests
     SET status = p_decision, decided_at = now(), decided_by = auth.uid(),
         decision_note = NULLIF(left(btrim(COALESCE(p_note, '')), 500), '')
   WHERE id = v_r.id;
  RETURN p_decision;
END;
$$;

REVOKE ALL ON FUNCTION public._lease_social_earliest_date() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lease_social_day_conflict(uuid, date, time, time, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lease_social_rule_check(uuid, date, time, time, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lease_social_request(text, text, date, time, time, text, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lease_social_request(text, text, date, time, time, text, integer, text, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.decide_lease_social_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_lease_social_request(uuid, text, text) TO authenticated;

-- 6. Make or replace the tenant's link in one step (admin only) ------------------
CREATE OR REPLACE FUNCTION public.rotate_lease_social_link(p_tenant uuid, p_token_hash text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can make a social link';
  END IF;
  UPDATE public.lease_social_links SET active = false, revoked_at = now()
   WHERE tenant_id = p_tenant AND active;
  INSERT INTO public.lease_social_links (tenant_id, token_hash, created_by)
  VALUES (p_tenant, p_token_hash, auth.uid()) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.rotate_lease_social_link(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rotate_lease_social_link(uuid, text) TO authenticated;
