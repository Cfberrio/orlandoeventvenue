-- Lessee requests: OEV can edit what the lessee sent, and edit the text of the
-- request page (2026-12-22, Cristian for Luis: "que mi jefe pueda ver la
-- informacion que llena y pueda editar eso tambien que les sale").
--
-- A. public.admin_edit_lease_request: an admin corrects a PENDING request
--    (date, hours, event name, guests, notes, contact) before approving it.
--    Same rules as a new request (public._lease_request_for 'check'), with the
--    request itself left out of the overlap check. Kind never changes, and an
--    approved request is not editable here (its calendar blocks already exist:
--    cancel it and have the lessee send a new one).
-- B. public.lease_request_copy: wording overrides for /requests/<token> and the
--    Lessee Dashboard, per key and language. No row = the text in the code.
--    Public read (it is the page's own text), admin write.
-- Idempotent.

-- A. Edit a pending request ---------------------------------------------------------
ALTER TABLE public.lease_hours_requests
  ADD COLUMN IF NOT EXISTS edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS edited_by uuid;
ALTER TABLE public.lease_social_requests
  ADD COLUMN IF NOT EXISTS edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS edited_by uuid;

-- p_kind: 'social' or 'hours' (which table). p_input: same keys as a request:
-- date, end_date (closed only), start, end, event_name, guests, notes,
-- contact_name, contact_phone. Returns {ok, state: 'edited'} or the same
-- refusal object the request page shows ({ok:false, state:'refused', reason}).
CREATE OR REPLACE FUNCTION public.admin_edit_lease_request(p_kind text, p_id uuid, p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_tenant uuid;
  v_kind text;
  v_status text;
  v_created date;
  v_input jsonb;
  v_result jsonb;
  v_from date;
  v_to date;
  v_start time;
  v_end time;
  v_guests integer;
  v_contact text;
  v_phone text;
  v_notes text;
  v_name text;
  v_short boolean;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can edit a lessee request';
  END IF;
  IF p_kind NOT IN ('social', 'hours') OR p_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
  END IF;

  -- Locks. The lessee dashboard takes the tenant lock, then the row; the
  -- decide_* functions take the row, then the tenant lock. To never deadlock
  -- with either: read the tenant without a lock (it never changes), take the
  -- tenant lock (waiting behind the dashboard is fine), then try the row with
  -- NOWAIT. If an Approve / Decline holds the row right now, answer "busy"
  -- at once instead of waiting on it.
  IF p_kind = 'social' THEN
    SELECT tenant_id INTO v_tenant FROM public.lease_social_requests WHERE id = p_id;
  ELSE
    SELECT tenant_id INTO v_tenant FROM public.lease_hours_requests WHERE id = p_id;
  END IF;
  IF v_tenant IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'state', 'refused', 'reason', jsonb_build_object('code', 'not_found'));
  END IF;

  -- Same lock as a new request / a dashboard change: nothing else for this
  -- lessee can pass the overlap check while this edit runs.
  PERFORM pg_advisory_xact_lock(hashtext('lease_social_tenant:' || v_tenant::text));

  BEGIN
    IF p_kind = 'social' THEN
      SELECT 'social', status, (created_at AT TIME ZONE 'America/New_York')::date
        INTO v_kind, v_status, v_created
        FROM public.lease_social_requests WHERE id = p_id FOR UPDATE NOWAIT;
    ELSE
      SELECT kind, status, (created_at AT TIME ZONE 'America/New_York')::date
        INTO v_kind, v_status, v_created
        FROM public.lease_hours_requests WHERE id = p_id FOR UPDATE NOWAIT;
    END IF;
  EXCEPTION WHEN lock_not_available THEN
    RETURN jsonb_build_object('ok', false, 'state', 'refused', 'reason', jsonb_build_object('code', 'request_busy'));
  END;

  IF v_status IS DISTINCT FROM 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'state', 'refused', 'reason', jsonb_build_object('code', 'not_pending'));
  END IF;

  BEGIN
    v_from   := NULLIF(p_input->>'date', '')::date;
    v_to     := COALESCE(NULLIF(p_input->>'end_date', '')::date, v_from);
    v_start  := NULLIF(p_input->>'start', '')::time;
    v_end    := NULLIF(p_input->>'end', '')::time;
    v_guests := NULLIF(p_input->>'guests', '')::integer;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'state', 'bad_request');
  END;
  IF v_kind <> 'closed' THEN v_to := v_from; END IF;

  -- Run the request rules with this request taken out (so it does not overlap
  -- itself), then always roll that back: only the verdict is kept.
  v_input := COALESCE(p_input, '{}'::jsonb) || jsonb_build_object('kind', v_kind);
  BEGIN
    IF p_kind = 'social' THEN
      UPDATE public.lease_social_requests SET status = 'cancelled' WHERE id = p_id;
    ELSE
      UPDATE public.lease_hours_requests SET status = 'cancelled' WHERE id = p_id;
    END IF;
    v_result := public._lease_request_for(NULL, v_tenant, 'check', NULL, v_input);
    RAISE EXCEPTION USING ERRCODE = 'OEV02';
  EXCEPTION WHEN SQLSTATE 'OEV02' THEN
    NULL;
  END;
  IF v_result IS NULL OR v_result->>'state' IS DISTINCT FROM 'available' THEN
    RETURN COALESCE(v_result, jsonb_build_object('ok', false, 'state', 'error'));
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

  -- Short notice is measured from the day the lessee sent it, not from today:
  -- an OEV correction does not make an on-time request late.
  v_short := v_from < v_created + CASE WHEN v_kind = 'social' THEN 14 ELSE 30 END;

  IF p_kind = 'social' THEN
    UPDATE public.lease_social_requests
       SET event_date = v_from, start_time = v_start, end_time = v_end, ends_next_day = v_end <= v_start,
           event_name = v_name, expected_guests = v_guests, notes = v_notes,
           contact_name = v_contact, contact_phone = v_phone, short_notice = v_short,
           edited_at = now(), edited_by = auth.uid()
     WHERE id = p_id AND status = 'pending';
  ELSE
    UPDATE public.lease_hours_requests
       SET start_date = v_from, end_date = v_to,
           start_time = CASE WHEN v_kind = 'closed' THEN NULL ELSE v_start END,
           end_time = CASE WHEN v_kind = 'closed' THEN NULL ELSE v_end END,
           ends_next_day = v_kind <> 'closed' AND v_end <= v_start,
           reason = v_notes, contact_name = v_contact, contact_phone = v_phone, short_notice = v_short,
           edited_at = now(), edited_by = auth.uid()
     WHERE id = p_id AND status = 'pending';
  END IF;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'state', 'refused', 'reason', jsonb_build_object('code', 'not_pending'));
  END IF;

  RETURN jsonb_build_object('ok', true, 'state', 'edited', 'short_notice', v_short);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_edit_lease_request(text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_edit_lease_request(text, uuid, jsonb) TO authenticated;

-- B. Editable page text -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lease_request_copy (
  key text NOT NULL,
  lang text NOT NULL,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (key, lang),
  CONSTRAINT lease_request_copy_lang_check CHECK (lang IN ('en', 'es')),
  CONSTRAINT lease_request_copy_key_check CHECK (key ~ '^[A-Za-z][A-Za-z0-9.]{0,59}$'),
  CONSTRAINT lease_request_copy_value_check CHECK (length(btrim(value)) BETWEEN 1 AND 2000)
);

ALTER TABLE public.lease_request_copy ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_request_copy FROM anon, authenticated;
GRANT SELECT ON public.lease_request_copy TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.lease_request_copy TO authenticated;

DROP POLICY IF EXISTS "Anyone reads lessee page text" ON public.lease_request_copy;
CREATE POLICY "Anyone reads lessee page text" ON public.lease_request_copy
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Admins write lessee page text" ON public.lease_request_copy;
CREATE POLICY "Admins write lessee page text" ON public.lease_request_copy
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- Who changed a text and when, set by the database (not trusted from the page).
CREATE OR REPLACE FUNCTION public._lease_request_copy_stamp()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := auth.uid();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS lease_request_copy_stamp ON public.lease_request_copy;
CREATE TRIGGER lease_request_copy_stamp
  BEFORE INSERT OR UPDATE ON public.lease_request_copy
  FOR EACH ROW EXECUTE FUNCTION public._lease_request_copy_stamp();

-- One Save on the Leases page = one transaction: every changed text is saved or
-- none is. p_changes: [{key, lang, value}]; value NULL or '' = back to default.
CREATE OR REPLACE FUNCTION public.save_lease_request_copy(p_changes jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_c jsonb;
  v_value text;
  v_n integer := 0;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can edit the lessee page text';
  END IF;
  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'array' OR jsonb_array_length(p_changes) > 200 THEN
    RAISE EXCEPTION 'bad changes';
  END IF;
  FOR v_c IN SELECT * FROM jsonb_array_elements(p_changes) LOOP
    v_value := NULLIF(btrim(COALESCE(v_c->>'value', '')), '');
    IF v_value IS NULL THEN
      DELETE FROM public.lease_request_copy WHERE key = v_c->>'key' AND lang = v_c->>'lang';
    ELSE
      INSERT INTO public.lease_request_copy (key, lang, value)
      VALUES (v_c->>'key', v_c->>'lang', v_value)
      ON CONFLICT (key, lang) DO UPDATE SET value = EXCLUDED.value;
    END IF;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.save_lease_request_copy(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_lease_request_copy(jsonb) TO authenticated;
