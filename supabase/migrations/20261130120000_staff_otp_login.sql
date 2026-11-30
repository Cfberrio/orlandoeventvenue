-- Staff OTP login (2026-11-30).
--
-- Until now the staff portal "logged in" by typing an email: the browser kept
-- a plain object in localStorage and queried the database as the public anon
-- role. Anyone who knew a staff email could open the portal.
--
-- New model: each staff member gets a real Supabase Auth user, created on
-- first login by the staff-login-code edge function, which mails a one-time
-- code. That user is linked to its staff_members row through user_id.
--
-- Deliberately NOT done: giving staff the 'staff' role in user_roles. Every
-- is_admin_or_staff() policy grants that role full write access (ALL) on
-- bookings, venue_pricing, stripe_connect_transfers, scheduled_jobs,
-- booking_addon_invoices and more. A signed-in staff member would be able to
-- mark a booking paid or change prices. Instead, signed-in staff get exactly
-- the reads the anon role has today, through is_active_staff(), and nothing
-- else. Writes keep going through the existing SECURITY DEFINER RPCs
-- (staff_submit_cleaning_report, staff_unassign_self).

ALTER TABLE public.staff_members
  ADD COLUMN IF NOT EXISTS user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.staff_members.user_id IS
  'Auth user that signs in to the staff portal with an emailed one-time code. Set by the staff-login-code edge function.';

CREATE OR REPLACE FUNCTION public.is_active_staff(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.staff_members
    WHERE user_id = _user_id
      AND is_active = true
  );
$$;

REVOKE ALL ON FUNCTION public.is_active_staff(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_staff(uuid) TO authenticated, service_role;

-- Read-only mirrors of the anon SELECT policies the portal relies on today.
-- Once every staff member signs in with a code, the anon versions can go.

DROP POLICY IF EXISTS "Active staff can read bookings" ON public.bookings;
CREATE POLICY "Active staff can read bookings"
  ON public.bookings FOR SELECT TO authenticated
  USING (public.is_active_staff(auth.uid()));

DROP POLICY IF EXISTS "Active staff can read assignments" ON public.booking_staff_assignments;
CREATE POLICY "Active staff can read assignments"
  ON public.booking_staff_assignments FOR SELECT TO authenticated
  USING (public.is_active_staff(auth.uid()));

DROP POLICY IF EXISTS "Active staff can read cleaning reports" ON public.booking_cleaning_reports;
CREATE POLICY "Active staff can read cleaning reports"
  ON public.booking_cleaning_reports FOR SELECT TO authenticated
  USING (public.is_active_staff(auth.uid()));

-- Own row only. anon is limited to (id, full_name, email, role, is_active) by
-- a column grant, but authenticated holds the table-wide SELECT the admin
-- dashboard needs, so a broad policy here would show every staff member's
-- hourly_rate, payroll_type and phone. The portal only reads its own row.
DROP POLICY IF EXISTS "Active staff can read staff members" ON public.staff_members;
DROP POLICY IF EXISTS "Active staff can read own staff row" ON public.staff_members;
CREATE POLICY "Active staff can read own staff row"
  ON public.staff_members FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND is_active = true AND public.is_active_staff(auth.uid()));
