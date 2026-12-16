-- S-10 / OEV Ops phase 6, step 3 of 3 (ClickUp 1dfqjx6wk8w).
--
-- DO NOT APPLY until orlandoeventvenue.org is published with the front that
-- uses get_public_booked_slots, create_public_booking and
-- get_booking_confirmation. Applied earlier, it stops web bookings.
-- Check first: the live assets/Book-*.js chunk must contain
-- "create_public_booking".
--
-- After this, the public key reads 0 rows of bookings, assignments, cleaning
-- reports and staff. Rollback: docs/app/CIERRE-ACCESO-PUBLICO.md.

BEGIN;

DO $guard$
BEGIN
  IF to_regprocedure('public.create_public_booking(jsonb)') IS NULL
     OR to_regprocedure('public.current_staff_member_id()') IS NULL THEN
    RAISE EXCEPTION 'Apply 20261216170000 and 20261216171000 first';
  END IF;
END;
$guard$;

DROP POLICY IF EXISTS "Allow anon to read bookings data" ON public.bookings;
DROP POLICY IF EXISTS "Anyone can lookup booking by reservation_number" ON public.bookings;
DROP POLICY IF EXISTS "Active staff can read bookings" ON public.bookings;
DROP POLICY IF EXISTS "Public can create pending booking" ON public.bookings;
DROP POLICY IF EXISTS "Public can update own fresh pending booking" ON public.bookings;
DROP POLICY IF EXISTS "Anon can mark bar customer contacted" ON public.bookings;

DROP POLICY IF EXISTS "Allow anon to read assignments for staff lookup" ON public.booking_staff_assignments;
DROP POLICY IF EXISTS "Allow anon to read bookings for staff portal" ON public.booking_staff_assignments;
DROP POLICY IF EXISTS "Active staff can read assignments" ON public.booking_staff_assignments;

DROP POLICY IF EXISTS "Allow anon to read cleaning reports for staff" ON public.booking_cleaning_reports;
-- TO public, and true for any report whose booking has staff: it would keep
-- the reports readable to any signed-in account.
DROP POLICY IF EXISTS "Staff can view their cleaning reports" ON public.booking_cleaning_reports;
DROP POLICY IF EXISTS "Active staff can read cleaning reports" ON public.booking_cleaning_reports;

DROP POLICY IF EXISTS "Allow public email lookup for staff login" ON public.staff_members;

-- This view runs as its owner, so it skips the rules above and showed staff
-- names and emails to anyone. No code uses it.
REVOKE ALL ON public.booking_custodial_staff FROM PUBLIC, anon, authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
