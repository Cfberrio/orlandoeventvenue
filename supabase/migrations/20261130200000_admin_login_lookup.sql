-- Admin sign-in with an emailed code (OEV Ops app, phase 2 — 2026-11-30).
--
-- staff-login-code now also serves the office account: when the submitted
-- email belongs to an admin (user_roles.role = 'admin'), the code is generated
-- for that account and mailed to the business Gmail, not to the account's own
-- address (decision D1 = B: the admin types admin@orlandoeventvenue.org, the
-- code lands in orlandoeventvenue@gmail.com). The password stays as backup.
--
-- The edge function needs to know whether an email is an admin BEFORE it calls
-- auth.admin.generateLink: for an unknown email, generateLink(magiclink)
-- creates the auth user, so it can only run once the account is known to
-- exist. supabase-js has no "get user by email", hence this lookup.
--
-- service_role only. Not callable by anon or signed-in users: it answers "is
-- this email an admin", which must not leak to the public.

CREATE OR REPLACE FUNCTION public.get_admin_login_user_id(p_email text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT u.id
  FROM auth.users u
  WHERE lower(u.email) = lower(trim(p_email))
    AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until < now())
    AND EXISTS (
      SELECT 1 FROM public.user_roles r
      WHERE r.user_id = u.id AND r.role = 'admin'
    )
  LIMIT 1;
$$;

COMMENT ON FUNCTION public.get_admin_login_user_id(text) IS
  'Auth user id of the admin account with this email, or NULL. service_role only (staff-login-code admin branch).';

REVOKE ALL ON FUNCTION public.get_admin_login_user_id(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_login_user_id(text) TO service_role;
