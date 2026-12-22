-- OEV Lessee Dashboard: daily cap on sign-in codes (ClickUp 1dfqjx71c82, 2026-12-22).
--
-- Review finding: each new code resets the 5-try limit, so many IPs could keep
-- asking for codes and keep guessing. At most 10 codes per contact in 24 hours
-- (so at most 50 guesses a day at 1 in a million each). Past the cap the edge
-- function still answers "code sent", so the cap does not reveal who has access.
-- The advisory lock keeps two parallel requests from both slipping under the cap.
CREATE OR REPLACE FUNCTION public.lease_portal_issue_code(p_email text, p_code text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_c public.lease_contacts%ROWTYPE;
  v_tenant text;
  v_recent int;
BEGIN
  IF p_code IS NULL OR p_code !~ '^[0-9]{6}$' THEN
    RAISE EXCEPTION 'bad code shape';
  END IF;
  v_c := public._lease_portal_contact(p_email);
  IF v_c.id IS NULL THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lease_portal_code:' || v_c.id::text));
  SELECT count(*) INTO v_recent FROM public.lease_portal_codes
   WHERE contact_id = v_c.id AND created_at > now() - interval '24 hours';
  IF v_recent >= 10 THEN
    RETURN jsonb_build_object('ok', false, 'state', 'daily_cap');
  END IF;

  SELECT COALESCE(t.dba, t.legal_name) INTO v_tenant FROM public.lease_tenants t WHERE t.id = v_c.tenant_id;

  UPDATE public.lease_portal_codes SET used_at = now()
   WHERE contact_id = v_c.id AND used_at IS NULL;
  INSERT INTO public.lease_portal_codes (contact_id, code_hash, expires_at)
  VALUES (v_c.id, public._lease_portal_code_hash(v_c.id, p_code), now() + interval '15 minutes');
  -- Old codes are useless after a day (kept that long for the cap above).
  DELETE FROM public.lease_portal_codes WHERE created_at < now() - interval '1 day';

  RETURN jsonb_build_object('ok', true, 'email', lower(btrim(v_c.email)), 'name', v_c.name, 'tenant_name', v_tenant);
END;
$$;

REVOKE ALL ON FUNCTION public.lease_portal_issue_code(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lease_portal_issue_code(text, text) TO service_role;
