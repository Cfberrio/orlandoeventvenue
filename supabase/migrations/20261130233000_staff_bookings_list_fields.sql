-- get_staff_bookings: the fields the staff list page needs (OEV Ops, phase 3b
-- — 2026-11-30). The /staff list and the app now read through this RPC
-- instead of booking_staff_assignments + bookings directly, so the Bar Vendor
-- card (bar package, guest count, "contact the client by" deadline) and the
-- accept/decline deadline come from here.
--
-- Still money-free: every column is listed by name, never b.*. The added
-- columns are bar service details and assignment deadlines, no amounts.
--
-- RETURNS TABLE changes shape, so CREATE OR REPLACE is not enough: drop and
-- recreate, then restore the grants. Nothing in the deployed front calls this
-- RPC yet (the phase 3b front ships after this migration).

DROP FUNCTION IF EXISTS public.get_staff_bookings(date, date);

CREATE FUNCTION public.get_staff_bookings(
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL
)
RETURNS TABLE (
  booking_id uuid,
  reservation_number text,
  event_date date,
  start_time time,
  end_time time,
  booking_type text,
  event_type text,
  event_type_other text,
  number_of_guests integer,
  full_name text,
  company text,
  lifecycle_status text,
  package text,
  package_start_time time,
  package_end_time time,
  bar_package text,
  bar_package_label text,
  bar_guest_count integer,
  bar_customer_contacted boolean,
  bar_client_phone_released boolean,
  assignment_id uuid,
  assignment_role text,
  assignment_type text,
  assignment_status text,
  response_status text,
  response_due_at timestamptz,
  customer_contact_due_at timestamptz,
  customer_contacted boolean,
  scheduled_date date,
  scheduled_start_time time,
  scheduled_end_time time
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH me AS (
    SELECT sm.id
    FROM public.staff_members sm
    WHERE sm.user_id = auth.uid()
      AND sm.is_active = true
  ),
  mine AS (
    -- One row per booking even if a duplicate assignment exists (ST2-12).
    SELECT DISTINCT ON (a.booking_id) a.*
    FROM public.booking_staff_assignments a
    JOIN me ON me.id = a.staff_id
    WHERE a.booking_id IS NOT NULL
      AND COALESCE(a.status, 'assigned') <> 'cancelled'
      AND a.response_status IS DISTINCT FROM 'rejected'
    ORDER BY a.booking_id, a.created_at ASC
  )
  SELECT
    b.id,
    b.reservation_number,
    b.event_date,
    b.start_time,
    b.end_time,
    b.booking_type::text,
    b.event_type,
    b.event_type_other,
    b.number_of_guests,
    b.full_name,
    b.company,
    b.lifecycle_status,
    b.package::text,
    b.package_start_time,
    b.package_end_time,
    b.bar_package::text,
    b.bar_package_label,
    b.bar_guest_count,
    b.bar_customer_contacted,
    b.bar_client_phone_released,
    m.id,
    m.assignment_role,
    m.assignment_type,
    m.status,
    m.response_status,
    m.response_due_at,
    m.customer_contact_due_at,
    m.customer_contacted,
    m.scheduled_date,
    m.scheduled_start_time,
    m.scheduled_end_time
  FROM mine m
  JOIN public.bookings b ON b.id = m.booking_id
  WHERE b.lifecycle_status <> 'cancelled'
    AND b.status::text <> 'cancelled'
    AND (p_from IS NULL OR b.event_date >= p_from)
    AND (p_to IS NULL OR b.event_date <= p_to)
  ORDER BY b.event_date ASC, b.start_time ASC NULLS LAST;
$$;

COMMENT ON FUNCTION public.get_staff_bookings(date, date) IS
  'Money-free list of the calling staff member''s assigned bookings (auth.uid()). Used by the OEV Ops app and /staff.';

REVOKE ALL ON FUNCTION public.get_staff_bookings(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_staff_bookings(date, date) TO authenticated, service_role;
