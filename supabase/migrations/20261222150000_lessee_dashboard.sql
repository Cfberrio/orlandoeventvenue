-- OEV Lessee Dashboard (ClickUp 1dfqjx71c82, Luis 2026-12-22: "we should have
-- them do this on a dashboard").
--
-- Each lessee contact with an email on the Leases page signs in at
-- orlandoeventvenue.org/lessee with a 6-digit code sent to that email. The
-- dashboard shows only that lessee's schedule and requests. From it they can:
--   * send a holiday / day off, different hours, extra hours or social request
--     (same rules as the request link: public.lease_request);
--   * change or withdraw a request that is still waiting for approval;
--   * ask OEV to cancel an approved one (OEV cancels it; nothing auto-applies).
--
-- Deliberately NOT Supabase Auth users: an `authenticated` session would
-- inherit every policy written for the admin dashboard. Lessees get an opaque
-- session token instead (only its SHA-256 is stored) and every read and write
-- goes through public.lease_portal, locked to the session's lessee. Codes and
-- sessions are service-role only.
--
-- Also here: Luis's checklist for the calendars nobody syncs automatically
-- (Peerspace and Google Calendar), kept on each request as outside_calendars.
-- Idempotent.

-- 1. Codes and sessions ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lease_portal_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.lease_contacts(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lease_portal_codes_hash_check CHECK (code_hash ~ '^[0-9a-f]{64}$')
);
CREATE INDEX IF NOT EXISTS lease_portal_codes_contact_idx
  ON public.lease_portal_codes(contact_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.lease_portal_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.lease_tenants(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.lease_contacts(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  preview boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT lease_portal_sessions_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT lease_portal_sessions_who_check CHECK (preview OR contact_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS lease_portal_sessions_tenant_idx
  ON public.lease_portal_sessions(tenant_id, created_at DESC);

ALTER TABLE public.lease_portal_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lease_portal_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_portal_codes, public.lease_portal_sessions FROM anon, authenticated;
-- The Leases page shows who signed in and when (no token hashes).
GRANT SELECT (id, tenant_id, contact_id, preview, created_at, expires_at, last_seen_at, revoked_at)
  ON public.lease_portal_sessions TO authenticated;
DROP POLICY IF EXISTS "Admins read lessee sessions" ON public.lease_portal_sessions;
CREATE POLICY "Admins read lessee sessions" ON public.lease_portal_sessions
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- 2. What the dashboard adds to each request -------------------------------------
ALTER TABLE public.lease_hours_requests
  ADD COLUMN IF NOT EXISTS portal_session_id uuid REFERENCES public.lease_portal_sessions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_request_note text,
  ADD COLUMN IF NOT EXISTS outside_calendars text;
ALTER TABLE public.lease_social_requests
  ADD COLUMN IF NOT EXISTS portal_session_id uuid REFERENCES public.lease_portal_sessions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_request_note text,
  ADD COLUMN IF NOT EXISTS outside_calendars text;

DO $chk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lease_hours_requests_outside_check') THEN
    ALTER TABLE public.lease_hours_requests ADD CONSTRAINT lease_hours_requests_outside_check
      CHECK (outside_calendars IS NULL OR outside_calendars IN ('done', 'undone'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lease_social_requests_outside_check') THEN
    ALTER TABLE public.lease_social_requests ADD CONSTRAINT lease_social_requests_outside_check
      CHECK (outside_calendars IS NULL OR outside_calendars IN ('done', 'undone'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lease_hours_requests_cancel_note_check') THEN
    ALTER TABLE public.lease_hours_requests ADD CONSTRAINT lease_hours_requests_cancel_note_check
      CHECK (cancel_request_note IS NULL OR length(cancel_request_note) <= 500);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lease_social_requests_cancel_note_check') THEN
    ALTER TABLE public.lease_social_requests ADD CONSTRAINT lease_social_requests_cancel_note_check
      CHECK (cancel_request_note IS NULL OR length(cancel_request_note) <= 500);
  END IF;
END $chk$;

COMMENT ON COLUMN public.lease_hours_requests.outside_calendars IS
  'Peerspace + Google Calendar are updated by hand: done = matched after approval, undone = removed again after a cancel.';
COMMENT ON COLUMN public.lease_social_requests.outside_calendars IS
  'Peerspace + Google Calendar are updated by hand: done = matched after approval, undone = removed again after a cancel.';

-- 3. The request rules, callable without a link ----------------------------------
-- public.lease_request (the link) now only resolves its link and calls this.
-- The body is the 2026-12-18 lease_request unchanged except: the link's id and
-- tenant come in as p_link_id / p_link_tenant. The dashboard passes
-- (NULL, its lessee).
CREATE OR REPLACE FUNCTION public._lease_request_for(
  p_link_id uuid,
  p_link_tenant uuid,
  p_action text,
  p_tenant uuid DEFAULT NULL,
  p_input jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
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
  IF p_link_tenant IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.lease_tenants t WHERE t.id = p_link_tenant AND t.status <> 'former') THEN
    RETURN jsonb_build_object('ok', false, 'state', 'invalid_link');
  END IF;

  IF p_action = 'info' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', t.id, 'name', COALESCE(t.dba, t.legal_name), 'allows_socials', t.allows_socials)
             ORDER BY COALESCE(t.dba, t.legal_name)), '[]'::jsonb)
      INTO v_tenants
      FROM public.lease_tenants t
     WHERE t.status <> 'former'
       AND (p_link_tenant IS NULL OR t.id = p_link_tenant);

    -- A tenant's own link also lists their upcoming requests. The general link
    -- does not list them. Accepted (Luis wants one link for every lessee): a
    -- holder can still pick any lessee and see that lessee's regular hours in a
    -- check, and send requests in their name. Luis approves every request and
    -- the answer goes to that lessee's own contacts.
    IF p_link_tenant IS NOT NULL THEN
      SELECT COALESCE(jsonb_agg(x ORDER BY x->>'date', x->>'start'), '[]'::jsonb) INTO v_requests FROM (
        SELECT jsonb_build_object('id', r.id, 'kind', 'social', 'date', r.event_date, 'end_date', r.event_date,
                 'start', to_char(r.start_time, 'HH24:MI'), 'end', to_char(r.end_time, 'HH24:MI'),
                 'ends_next_day', r.ends_next_day, 'label', r.event_name, 'status', r.status) x
          FROM public.lease_social_requests r
         WHERE r.tenant_id = p_link_tenant AND r.event_date >= v_today
        UNION ALL
        SELECT jsonb_build_object('id', h.id, 'kind', h.kind, 'date', h.start_date, 'end_date', h.end_date,
                 'start', to_char(h.start_time, 'HH24:MI'), 'end', to_char(h.end_time, 'HH24:MI'),
                 'ends_next_day', h.ends_next_day, 'label', h.reason, 'status', h.status)
          FROM public.lease_hours_requests h
         WHERE h.tenant_id = p_link_tenant AND h.end_date >= v_today
      ) q;
    END IF;

    RETURN jsonb_build_object('ok', true, 'state', 'info',
      'mode', CASE WHEN p_link_tenant IS NULL THEN 'general' ELSE 'tenant' END,
      'tenants', v_tenants, 'today', v_today,
      'requests', COALESCE(v_requests, '[]'::jsonb));
  END IF;

  IF p_action NOT IN ('check', 'submit') THEN
    RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
  END IF;

  -- Who is asking: the link's own tenant, or the one picked on the general link.
  IF p_link_tenant IS NOT NULL AND p_tenant IS NOT NULL AND p_tenant <> p_link_tenant THEN
    RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
  END IF;
  SELECT * INTO v_tenant FROM public.lease_tenants
   WHERE id = COALESCE(p_link_tenant, p_tenant) AND status <> 'former';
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
    VALUES (v_tenant.id, v_lease_id, p_link_id, v_from, v_start, v_end, v_end <= v_start,
            v_name, v_guests, v_contact, v_phone, v_notes, v_short)
    RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.lease_hours_requests (
      tenant_id, lease_id, link_id, kind, start_date, end_date, start_time, end_time, ends_next_day,
      reason, contact_name, contact_phone, short_notice)
    VALUES (v_tenant.id, v_lease_id, p_link_id, v_kind, v_from, v_to,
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

CREATE OR REPLACE FUNCTION public.lease_request(
  p_token_hash text,
  p_action text,
  p_tenant uuid DEFAULT NULL,
  p_input jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_link public.lease_social_links%ROWTYPE;
BEGIN
  SELECT * INTO v_link FROM public.lease_social_links WHERE token_hash = p_token_hash AND active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'state', 'invalid_link');
  END IF;
  RETURN public._lease_request_for(v_link.id, v_link.tenant_id, p_action, p_tenant, p_input);
END;
$$;

-- 4. Sign in ----------------------------------------------------------------------
-- The contact that may sign in with this email: a lessee contact with that
-- email, lessee not former. NULL when nobody (the caller answers the same).
CREATE OR REPLACE FUNCTION public._lease_portal_contact(p_email text)
RETURNS public.lease_contacts
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT c.* FROM public.lease_contacts c
    JOIN public.lease_tenants t ON t.id = c.tenant_id
   WHERE c.email IS NOT NULL
     AND lower(btrim(c.email)) = lower(btrim(p_email))
     AND t.status <> 'former'
   ORDER BY c.created_at, c.id
   LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public._lease_portal_code_hash(p_contact uuid, p_code text)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT encode(sha256(convert_to(p_contact::text || ':' || p_code, 'UTF8')), 'hex');
$$;

-- Stores a new code (the previous unused ones stop working) and returns who it
-- is for, so the edge function can email it. {ok:false} = nobody to send to.
CREATE OR REPLACE FUNCTION public.lease_portal_issue_code(p_email text, p_code text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_c public.lease_contacts%ROWTYPE;
  v_tenant text;
BEGIN
  IF p_code IS NULL OR p_code !~ '^[0-9]{6}$' THEN
    RAISE EXCEPTION 'bad code shape';
  END IF;
  v_c := public._lease_portal_contact(p_email);
  IF v_c.id IS NULL THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  SELECT COALESCE(t.dba, t.legal_name) INTO v_tenant FROM public.lease_tenants t WHERE t.id = v_c.tenant_id;

  UPDATE public.lease_portal_codes SET used_at = now()
   WHERE contact_id = v_c.id AND used_at IS NULL;
  INSERT INTO public.lease_portal_codes (contact_id, code_hash, expires_at)
  VALUES (v_c.id, public._lease_portal_code_hash(v_c.id, p_code), now() + interval '15 minutes');
  -- Old codes are useless after a day.
  DELETE FROM public.lease_portal_codes WHERE created_at < now() - interval '1 day';

  RETURN jsonb_build_object('ok', true, 'email', lower(btrim(v_c.email)), 'name', v_c.name, 'tenant_name', v_tenant);
END;
$$;

-- Checks the code and opens a 30-day session. 5 wrong tries burn the code.
CREATE OR REPLACE FUNCTION public.lease_portal_verify(p_email text, p_code text, p_session_hash text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_c public.lease_contacts%ROWTYPE;
  v_code public.lease_portal_codes%ROWTYPE;
BEGIN
  IF p_session_hash IS NULL OR p_session_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'bad session hash';
  END IF;
  v_c := public._lease_portal_contact(p_email);
  IF v_c.id IS NULL OR p_code IS NULL OR p_code !~ '^[0-9]{6}$' THEN
    RETURN jsonb_build_object('ok', false, 'state', 'wrong_code');
  END IF;

  SELECT * INTO v_code FROM public.lease_portal_codes
   WHERE contact_id = v_c.id AND used_at IS NULL AND expires_at > now()
   ORDER BY created_at DESC LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'state', 'wrong_code');
  END IF;

  IF v_code.code_hash <> public._lease_portal_code_hash(v_c.id, p_code) THEN
    UPDATE public.lease_portal_codes
       SET attempts = attempts + 1,
           used_at = CASE WHEN attempts + 1 >= 5 THEN now() ELSE NULL END
     WHERE id = v_code.id;
    RETURN jsonb_build_object('ok', false, 'state', 'wrong_code');
  END IF;

  UPDATE public.lease_portal_codes SET used_at = now() WHERE id = v_code.id AND used_at IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'state', 'wrong_code');
  END IF;
  INSERT INTO public.lease_portal_sessions (tenant_id, contact_id, token_hash, expires_at, last_seen_at)
  VALUES (v_c.tenant_id, v_c.id, p_session_hash, now() + interval '30 days', now());
  RETURN jsonb_build_object('ok', true, 'state', 'signed_in');
END;
$$;

-- 5. The dashboard ------------------------------------------------------------------
-- p_action: dashboard | check | submit | withdraw | ask_cancel | logout.
-- p_input for check/submit: the request link's fields, plus optional `replaces`
-- (a pending request of this lessee that the new one replaces, atomically).
-- withdraw / ask_cancel: id (+ note). A preview session (admin "view as
-- lessee") may only read and check.
CREATE OR REPLACE FUNCTION public.lease_portal(p_session_hash text, p_action text, p_input jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_s public.lease_portal_sessions%ROWTYPE;
  v_t public.lease_tenants%ROWTYPE;
  v_c public.lease_contacts%ROWTYPE;
  v_today date := public._lease_today();
  v_id uuid;
  v_replaces uuid;
  v_input jsonb;
  v_result jsonb;
  v_row jsonb;
  v_note text;
  v_calendar jsonb;
  v_requests jsonb;
BEGIN
  SELECT * INTO v_s FROM public.lease_portal_sessions
   WHERE token_hash = p_session_hash AND revoked_at IS NULL AND expires_at > now();
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'state', 'signed_out');
  END IF;
  SELECT * INTO v_t FROM public.lease_tenants WHERE id = v_s.tenant_id AND status <> 'former';
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'state', 'signed_out');
  END IF;
  IF NOT v_s.preview THEN
    -- Removing the contact or its email on the Leases page ends the access.
    SELECT * INTO v_c FROM public.lease_contacts
     WHERE id = v_s.contact_id AND tenant_id = v_s.tenant_id AND email IS NOT NULL;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'state', 'signed_out');
    END IF;
  END IF;

  IF p_action = 'logout' THEN
    UPDATE public.lease_portal_sessions SET revoked_at = now() WHERE id = v_s.id;
    RETURN jsonb_build_object('ok', true, 'state', 'signed_out');
  END IF;

  IF v_s.preview AND p_action NOT IN ('dashboard', 'check') THEN
    RETURN jsonb_build_object('ok', false, 'state', 'preview_read_only');
  END IF;

  IF v_s.last_seen_at IS NULL OR v_s.last_seen_at < now() - interval '5 minutes' THEN
    UPDATE public.lease_portal_sessions SET last_seen_at = now() WHERE id = v_s.id;
  END IF;

  -- ---------------------------------------------------------------- dashboard
  IF p_action = 'dashboard' THEN
    -- Next 8 weeks as the venue calendar sees them: regular hours that still
    -- stand, plus every approved change, day off, extra hours and social.
    SELECT COALESCE(jsonb_agg(x ORDER BY x->>'date', x->>'start' NULLS FIRST), '[]'::jsonb) INTO v_calendar FROM (
      SELECT jsonb_build_object('type', 'regular', 'date', r->>'date', 'end_date', r->>'date',
               'start', r->>'start', 'end', r->>'end', 'all_day', (r->>'all_day')::boolean,
               'ends_next_day', (r->>'end') <= (r->>'start') AND NOT (r->>'all_day')::boolean) x
        FROM jsonb_array_elements(public._lease_regular_hours(v_t.id, v_today, v_today + 55)) r
      UNION ALL
      SELECT jsonb_build_object('type', h.kind, 'date', h.start_date, 'end_date', h.end_date,
               'start', to_char(h.start_time, 'HH24:MI'), 'end', to_char(h.end_time, 'HH24:MI'),
               'all_day', h.kind = 'closed', 'ends_next_day', h.ends_next_day, 'request_id', h.id)
        FROM public.lease_hours_requests h
       WHERE h.tenant_id = v_t.id AND h.status = 'approved'
         AND h.end_date >= v_today AND h.start_date <= v_today + 55
      UNION ALL
      SELECT jsonb_build_object('type', 'social', 'date', r.event_date, 'end_date', r.event_date,
               'start', to_char(r.start_time, 'HH24:MI'), 'end', to_char(r.end_time, 'HH24:MI'),
               'all_day', false, 'ends_next_day', r.ends_next_day, 'label', r.event_name, 'request_id', r.id)
        FROM public.lease_social_requests r
       WHERE r.tenant_id = v_t.id AND r.status = 'approved'
         AND r.event_date >= v_today AND r.event_date <= v_today + 55
    ) q;

    -- Requests: everything still ahead, plus what was answered in the last 30 days.
    SELECT COALESCE(jsonb_agg(x ORDER BY x->>'date', x->>'start' NULLS FIRST), '[]'::jsonb) INTO v_requests FROM (
      SELECT jsonb_build_object('id', r.id, 'kind', 'social', 'date', r.event_date, 'end_date', r.event_date,
               'start', to_char(r.start_time, 'HH24:MI'), 'end', to_char(r.end_time, 'HH24:MI'),
               'ends_next_day', r.ends_next_day, 'event_name', r.event_name, 'guests', r.expected_guests,
               'notes', r.notes, 'contact_name', r.contact_name, 'contact_phone', r.contact_phone,
               'status', r.status, 'short_notice', r.short_notice, 'decision_note', r.decision_note,
               'withdrawn', r.withdrawn_at IS NOT NULL, 'cancel_requested', r.cancel_requested_at IS NOT NULL,
               'created_at', r.created_at) x
        FROM public.lease_social_requests r
       WHERE r.tenant_id = v_t.id
         AND (r.event_date >= v_today OR COALESCE(r.decided_at, r.created_at) > now() - interval '30 days')
      UNION ALL
      SELECT jsonb_build_object('id', h.id, 'kind', h.kind, 'date', h.start_date, 'end_date', h.end_date,
               'start', to_char(h.start_time, 'HH24:MI'), 'end', to_char(h.end_time, 'HH24:MI'),
               'ends_next_day', h.ends_next_day, 'notes', h.reason,
               'contact_name', h.contact_name, 'contact_phone', h.contact_phone,
               'status', h.status, 'short_notice', h.short_notice, 'decision_note', h.decision_note,
               'withdrawn', h.withdrawn_at IS NOT NULL, 'cancel_requested', h.cancel_requested_at IS NOT NULL,
               'created_at', h.created_at)
        FROM public.lease_hours_requests h
       WHERE h.tenant_id = v_t.id
         AND (h.end_date >= v_today OR COALESCE(h.decided_at, h.created_at) > now() - interval '30 days')
    ) q;

    RETURN jsonb_build_object('ok', true, 'state', 'dashboard', 'today', v_today, 'preview', v_s.preview,
      'tenant', jsonb_build_object('id', v_t.id, 'name', COALESCE(v_t.dba, v_t.legal_name),
                                   'allows_socials', v_t.allows_socials),
      'contact', CASE WHEN v_s.preview THEN NULL
                      ELSE jsonb_build_object('name', v_c.name, 'phone', v_c.phone, 'email', v_c.email) END,
      'calendar', v_calendar, 'requests', v_requests);
  END IF;

  -- ------------------------------------------------------------- check / submit
  IF p_action IN ('check', 'submit') THEN
    -- Who is sending it: the signed-in contact unless they typed another name.
    v_input := COALESCE(p_input, '{}'::jsonb) - 'replaces';
    IF NOT v_s.preview THEN
      IF NULLIF(btrim(COALESCE(v_input->>'contact_name', '')), '') IS NULL THEN
        v_input := v_input || jsonb_build_object('contact_name', v_c.name);
      END IF;
      IF NULLIF(btrim(COALESCE(v_input->>'contact_phone', '')), '') IS NULL AND v_c.phone IS NOT NULL THEN
        v_input := v_input || jsonb_build_object('contact_phone', v_c.phone);
      END IF;
    END IF;

    BEGIN
      v_replaces := NULLIF(p_input->>'replaces', '')::uuid;
    EXCEPTION WHEN others THEN
      RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
    END;

    IF v_replaces IS NULL THEN
      v_result := public._lease_request_for(NULL, v_t.id, p_action, NULL, v_input);
    ELSE
      -- Take the old request out, try the new one, and put everything back
      -- unless the new one was really stored (the block's rollback).
      BEGIN
        PERFORM pg_advisory_xact_lock(hashtext('lease_social_tenant:' || v_t.id::text));
        UPDATE public.lease_hours_requests
           SET status = 'cancelled', withdrawn_at = now(), decided_at = now(),
               decision_note = 'Changed by the lessee on the dashboard'
         WHERE id = v_replaces AND tenant_id = v_t.id AND status = 'pending';
        IF NOT FOUND THEN
          UPDATE public.lease_social_requests
             SET status = 'cancelled', withdrawn_at = now(), decided_at = now(),
                 decision_note = 'Changed by the lessee on the dashboard'
           WHERE id = v_replaces AND tenant_id = v_t.id AND status = 'pending';
          IF NOT FOUND THEN
            v_result := jsonb_build_object('ok', false, 'state', 'refused',
                                           'reason', jsonb_build_object('code', 'not_pending'));
            RAISE EXCEPTION USING ERRCODE = 'OEV01';
          END IF;
          DELETE FROM public.availability_blocks WHERE lease_social_request_id = v_replaces;
        END IF;
        v_result := public._lease_request_for(NULL, v_t.id, p_action, NULL, v_input);
        IF p_action = 'check' OR v_result->>'state' IS DISTINCT FROM 'submitted' THEN
          RAISE EXCEPTION USING ERRCODE = 'OEV01';
        END IF;
      EXCEPTION WHEN SQLSTATE 'OEV01' THEN
        NULL; -- rolled back; v_result says why
      END;
    END IF;

    IF p_action = 'submit' AND v_result->>'state' = 'submitted' THEN
      v_id := (v_result->>'request_id')::uuid;
      IF v_result->>'kind' = 'social' THEN
        UPDATE public.lease_social_requests SET portal_session_id = v_s.id WHERE id = v_id;
      ELSE
        UPDATE public.lease_hours_requests SET portal_session_id = v_s.id WHERE id = v_id;
      END IF;
      v_result := v_result || jsonb_build_object('contact_name', v_input->>'contact_name',
                                                 'contact_phone', v_input->>'contact_phone',
                                                 'replaces', v_replaces);
    END IF;
    RETURN v_result;
  END IF;

  -- ------------------------------------------------------ withdraw / ask_cancel
  IF p_action IN ('withdraw', 'ask_cancel') THEN
    BEGIN
      v_id := NULLIF(p_input->>'id', '')::uuid;
    EXCEPTION WHEN others THEN
      RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
    END;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
    END IF;
    v_note := NULLIF(left(btrim(regexp_replace(COALESCE(p_input->>'note', ''), '[\x00-\x1f\x7f]', ' ', 'g')), 500), '');
    PERFORM pg_advisory_xact_lock(hashtext('lease_social_tenant:' || v_t.id::text));

    IF p_action = 'withdraw' THEN
      UPDATE public.lease_hours_requests
         SET status = 'cancelled', withdrawn_at = now(), decided_at = now(),
             decision_note = 'Withdrawn by the lessee on the dashboard'
       WHERE id = v_id AND tenant_id = v_t.id AND status = 'pending'
      RETURNING jsonb_build_object('kind', kind, 'date', start_date, 'end_date', end_date,
                                   'start', to_char(start_time, 'HH24:MI'), 'end', to_char(end_time, 'HH24:MI'),
                                   'ends_next_day', ends_next_day) INTO v_row;
      IF v_row IS NULL THEN
        UPDATE public.lease_social_requests
           SET status = 'cancelled', withdrawn_at = now(), decided_at = now(),
               decision_note = 'Withdrawn by the lessee on the dashboard'
         WHERE id = v_id AND tenant_id = v_t.id AND status = 'pending'
        RETURNING jsonb_build_object('kind', 'social', 'date', event_date, 'end_date', event_date,
                                     'start', to_char(start_time, 'HH24:MI'), 'end', to_char(end_time, 'HH24:MI'),
                                     'ends_next_day', ends_next_day, 'event_name', event_name) INTO v_row;
        IF v_row IS NOT NULL THEN
          DELETE FROM public.availability_blocks WHERE lease_social_request_id = v_id;
        END IF;
      END IF;
    ELSE
      UPDATE public.lease_hours_requests
         SET cancel_requested_at = now(), cancel_request_note = v_note
       WHERE id = v_id AND tenant_id = v_t.id AND status = 'approved'
         AND cancel_requested_at IS NULL AND end_date >= v_today
      RETURNING jsonb_build_object('kind', kind, 'date', start_date, 'end_date', end_date,
                                   'start', to_char(start_time, 'HH24:MI'), 'end', to_char(end_time, 'HH24:MI'),
                                   'ends_next_day', ends_next_day) INTO v_row;
      IF v_row IS NULL THEN
        UPDATE public.lease_social_requests
           SET cancel_requested_at = now(), cancel_request_note = v_note
         WHERE id = v_id AND tenant_id = v_t.id AND status = 'approved'
           AND cancel_requested_at IS NULL AND event_date >= v_today
        RETURNING jsonb_build_object('kind', 'social', 'date', event_date, 'end_date', event_date,
                                     'start', to_char(start_time, 'HH24:MI'), 'end', to_char(end_time, 'HH24:MI'),
                                     'ends_next_day', ends_next_day, 'event_name', event_name) INTO v_row;
      END IF;
    END IF;

    IF v_row IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'state', 'refused', 'reason',
        jsonb_build_object('code', CASE WHEN p_action = 'withdraw' THEN 'not_pending' ELSE 'not_cancellable' END));
    END IF;
    RETURN jsonb_build_object('ok', true, 'state', CASE WHEN p_action = 'withdraw' THEN 'withdrawn' ELSE 'cancel_requested' END,
      'request', v_row || jsonb_build_object('id', v_id), 'note', v_note,
      'tenant_id', v_t.id, 'tenant_name', COALESCE(v_t.dba, v_t.legal_name), 'contact_name', v_c.name);
  END IF;

  RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
END;
$$;

-- 6. Admin -------------------------------------------------------------------------
-- "View as lessee": a 2-hour read-only session for the Leases page.
CREATE OR REPLACE FUNCTION public.lease_portal_preview(p_tenant uuid, p_session_hash text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can open a lessee preview';
  END IF;
  IF p_session_hash IS NULL OR p_session_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'bad session hash';
  END IF;
  INSERT INTO public.lease_portal_sessions (tenant_id, contact_id, token_hash, preview, created_by, expires_at)
  VALUES (p_tenant, NULL, p_session_hash, true, auth.uid(), now() + interval '2 hours')
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Signs every device of one lessee out.
CREATE OR REPLACE FUNCTION public.lease_portal_sign_out_tenant(p_tenant uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_n integer;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can sign lessees out';
  END IF;
  UPDATE public.lease_portal_sessions SET revoked_at = now()
   WHERE tenant_id = p_tenant AND revoked_at IS NULL AND expires_at > now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

-- Luis ticks Peerspace + Google Calendar off by hand. p_state: done | undone | NULL.
CREATE OR REPLACE FUNCTION public.mark_lease_request_outside(p_kind text, p_id uuid, p_state text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can update this';
  END IF;
  IF p_state IS NOT NULL AND p_state NOT IN ('done', 'undone') THEN
    RAISE EXCEPTION 'Unknown state %', p_state;
  END IF;
  IF p_kind = 'social' THEN
    UPDATE public.lease_social_requests SET outside_calendars = p_state WHERE id = p_id;
  ELSE
    UPDATE public.lease_hours_requests SET outside_calendars = p_state WHERE id = p_id;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request not found';
  END IF;
END;
$$;

-- 7. Grants ------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._lease_request_for(uuid, uuid, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lease_request(text, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lease_request(text, text, uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public._lease_portal_contact(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lease_portal_code_hash(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lease_portal_issue_code(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lease_portal_verify(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lease_portal(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lease_portal_issue_code(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lease_portal_verify(text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lease_portal(text, text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.lease_portal_preview(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lease_portal_sign_out_tenant(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_lease_request_outside(text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lease_portal_preview(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lease_portal_sign_out_tenant(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_lease_request_outside(text, uuid, text) TO authenticated;
