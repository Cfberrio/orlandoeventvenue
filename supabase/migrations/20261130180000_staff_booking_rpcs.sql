-- Staff booking reads without money (OEV Ops app, phase 1 — 2026-11-30).
--
-- The staff portal reads public.bookings directly today, which hands every
-- money column (base_rental, deposit_*, balance_*, total_amount, stripe_*...)
-- to anyone signed in as staff. These two RPCs are the money-free read path
-- for the iOS app and the web /staff pages.
--
-- Rules:
--   * The caller is resolved from auth.uid() -> staff_members.user_id
--     (active only). No staff id parameter, so nobody can read someone
--     else's schedule by passing an id.
--   * Only bookings the caller is assigned to: assignment not cancelled and
--     not rejected (same rule as isScheduledWork in src/lib/staffPortal.ts).
--   * Columns are listed one by one. Never SELECT b.* here: a new money
--     column added to bookings must not leak by default.
--   * Cancelled bookings (status OR lifecycle_status = 'cancelled') are not
--     returned by either RPC.
--   * Paid add-on invoices are merged in by the client: paying an add-on
--     does NOT update bookings.package / package hours / setup_breakdown /
--     tablecloths (stripe-webhook only copies bar_* fields), so the booking
--     row alone can say "no package" when the client bought one later.

CREATE OR REPLACE FUNCTION public.get_staff_bookings(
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
  assignment_id uuid,
  assignment_role text,
  assignment_type text,
  assignment_status text,
  response_status text,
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
    m.id,
    m.assignment_role,
    m.assignment_type,
    m.status,
    m.response_status,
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


-- Detail for one booking. Returns NULL when the caller is not an active staff
-- member assigned to it, or the booking is cancelled (same answer as "booking
-- does not exist", so the RPC does not reveal which booking ids are real).
CREATE OR REPLACE FUNCTION public.get_staff_booking_detail(p_booking_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_staff_id uuid;
  v_assignment public.booking_staff_assignments%ROWTYPE;
  v_result jsonb;
BEGIN
  SELECT sm.id INTO v_staff_id
  FROM public.staff_members sm
  WHERE sm.user_id = auth.uid()
    AND sm.is_active = true;

  IF v_staff_id IS NULL OR p_booking_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT a.* INTO v_assignment
  FROM public.booking_staff_assignments a
  WHERE a.booking_id = p_booking_id
    AND a.staff_id = v_staff_id
    AND COALESCE(a.status, 'assigned') <> 'cancelled'
    AND a.response_status IS DISTINCT FROM 'rejected'
  ORDER BY a.created_at ASC
  LIMIT 1;

  IF v_assignment.id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'booking', jsonb_build_object(
      'id', b.id,
      'reservation_number', b.reservation_number,
      'event_date', b.event_date,
      'start_time', b.start_time,
      'end_time', b.end_time,
      'booking_type', b.booking_type,
      'booking_origin', b.booking_origin,
      'event_type', b.event_type,
      'event_type_other', b.event_type_other,
      'number_of_guests', b.number_of_guests,
      'lifecycle_status', b.lifecycle_status,
      'full_name', b.full_name,
      'company', b.company,
      'email', b.email,
      'phone', b.phone,
      'client_notes', b.client_notes,
      'internal_notes', b.internal_notes,
      'package', b.package,
      'package_start_time', b.package_start_time,
      'package_end_time', b.package_end_time,
      'setup_breakdown', b.setup_breakdown,
      'tablecloths', b.tablecloths,
      'tablecloth_quantity', b.tablecloth_quantity,
      'beer_wine_service', b.beer_wine_service,
      'bar_package', b.bar_package,
      'bar_package_label', b.bar_package_label,
      'bar_guest_count', b.bar_guest_count,
      'bar_client_phone_released', b.bar_client_phone_released,
      'bar_customer_contacted', b.bar_customer_contacted,
      'bar_customer_contacted_at', b.bar_customer_contacted_at,
      'bar_internal_notes', b.bar_internal_notes
    ),
    'assignment', jsonb_build_object(
      'id', v_assignment.id,
      'assignment_role', v_assignment.assignment_role,
      'assignment_type', v_assignment.assignment_type,
      'status', v_assignment.status,
      'response_status', v_assignment.response_status,
      'scheduled_date', v_assignment.scheduled_date,
      'scheduled_start_time', v_assignment.scheduled_start_time,
      'scheduled_end_time', v_assignment.scheduled_end_time,
      'tasks', v_assignment.tasks,
      'customer_contact_due_at', v_assignment.customer_contact_due_at,
      'customer_contacted', v_assignment.customer_contacted,
      'customer_contacted_at', v_assignment.customer_contacted_at
    ),
    'team', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'full_name', t.full_name,
               'staff_role', t.role,
               'assignment_role', t.assignment_role,
               'is_me', t.staff_id = v_staff_id
             ) ORDER BY t.full_name)
      FROM (
        SELECT DISTINCT ON (a.staff_id) a.staff_id, a.assignment_role, sm.full_name, sm.role
        FROM public.booking_staff_assignments a
        JOIN public.staff_members sm ON sm.id = a.staff_id
        WHERE a.booking_id = b.id
          AND COALESCE(a.status, 'assigned') <> 'cancelled'
          AND a.response_status IS DISTINCT FROM 'rejected'
        ORDER BY a.staff_id, a.created_at ASC
      ) t
    ), '[]'::jsonb),
    'paid_addons', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'package', i.package,
               'package_start_time', i.package_start_time,
               'package_end_time', i.package_end_time,
               'setup_breakdown', i.setup_breakdown,
               'tablecloths', i.tablecloths,
               'tablecloth_quantity', i.tablecloth_quantity,
               'bar_package', i.bar_package,
               'bar_package_label', i.bar_package_label,
               'bar_guest_count', i.bar_guest_count,
               'paid_at', i.paid_at
             ) ORDER BY i.paid_at)
      FROM public.booking_addon_invoices i
      WHERE i.booking_id = b.id
        AND i.payment_status = 'paid'
        AND i.voided_at IS NULL
    ), '[]'::jsonb)
  )
  INTO v_result
  FROM public.bookings b
  WHERE b.id = p_booking_id
    AND b.lifecycle_status <> 'cancelled'
    AND b.status::text <> 'cancelled';

  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION public.get_staff_booking_detail(uuid) IS
  'Money-free detail of one booking for the calling staff member (auth.uid()), incl. team and paid add-ons. NULL if not assigned.';

REVOKE ALL ON FUNCTION public.get_staff_booking_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_staff_booking_detail(uuid) TO authenticated, service_role;
