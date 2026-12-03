-- Tablecloths for staff (ClickUp 1dfqjx6x0p9, 2026-12-02).
--
-- Problem: a client adds tablecloths after booking (add-on invoice) and the
-- cleaning/setup staff never see it; the office messages them by hand. The
-- booking also has no color, and OEV stocks black and white.
--
-- What this adds:
--   1. tablecloth_color ('black' | 'white') on bookings and on add-on invoices.
--      Price does not depend on color. NULL = not recorded (older rows).
--   2. booking_prep_checks: "set out before doors open" ticks per booking and
--      item. Written only through staff_set_prep_check (cleaning staff
--      assigned to the booking). Admins read it.
--   3. get_staff_booking_detail also returns the color, the add-on invoices
--      still PENDING payment (service fields only, never money) and the prep
--      checks, so staff see "10 x white, pending, confirm with the office".
--   4. get_staff_bookings gains one column, prep (jsonb), with the same
--      service-only sources, so the /staff list flags which events need
--      tablecloths or setup without opening each one.
--
-- What this does NOT do, on purpose: copy add-on quantities into the booking
-- row. bookings.tablecloths / package / setup_breakdown feed reschedule
-- repricing, revenue and payroll; writing an add-on there double counts it
-- (see 20261118150000_staff_paid_addons.sql). Staff and admin screens merge
-- the booking with its add-on invoices instead.

-- 1. Color --------------------------------------------------------------------

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS tablecloth_color text;

ALTER TABLE public.booking_addon_invoices
  ADD COLUMN IF NOT EXISTS tablecloth_color text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_tablecloth_color_check') THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT bookings_tablecloth_color_check
      CHECK (tablecloth_color IS NULL OR tablecloth_color IN ('black', 'white'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_addon_invoices_tablecloth_color_check') THEN
    ALTER TABLE public.booking_addon_invoices
      ADD CONSTRAINT booking_addon_invoices_tablecloth_color_check
      CHECK (tablecloth_color IS NULL OR tablecloth_color IN ('black', 'white'));
  END IF;
END $$;

COMMENT ON COLUMN public.bookings.tablecloth_color IS
  'Tablecloth color the client chose: black or white. NULL = not recorded. Does not change the price.';
COMMENT ON COLUMN public.booking_addon_invoices.tablecloth_color IS
  'Tablecloth color for this add-on: black or white. NULL = not recorded. Does not change the price.';

-- 2. Prep checks --------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.booking_prep_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  item text NOT NULL CHECK (item IN ('tablecloths', 'setup_breakdown')),
  done_at timestamptz NOT NULL DEFAULT now(),
  done_by_staff_id uuid REFERENCES public.staff_members(id) ON DELETE SET NULL,
  CONSTRAINT booking_prep_checks_booking_item_key UNIQUE (booking_id, item)
);

ALTER TABLE public.booking_prep_checks ENABLE ROW LEVEL SECURITY;

-- Read-only for the office. No INSERT/UPDATE/DELETE policy: writes go through
-- staff_set_prep_check (SECURITY DEFINER), which checks the assignment.
DROP POLICY IF EXISTS "Admin can read prep checks" ON public.booking_prep_checks;
CREATE POLICY "Admin can read prep checks"
  ON public.booking_prep_checks
  FOR SELECT TO authenticated
  USING (is_admin_or_staff(auth.uid()));

COMMENT ON TABLE public.booking_prep_checks IS
  'Items cleaning staff tick before doors open (tablecloths set out, setup done). One row per booking+item while ticked.';

-- Tick or untick one prep item. Caller = auth.uid() -> active staff member
-- with a cleaning assignment on the booking (same rule as
-- isCleaningAssignment in src/lib/staffPortal.ts). Returns the item state.
CREATE OR REPLACE FUNCTION public.staff_set_prep_check(
  p_booking_id uuid,
  p_item text,
  p_done boolean
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_staff_id uuid;
  v_row public.booking_prep_checks%ROWTYPE;
BEGIN
  IF p_item IS NULL OR p_item NOT IN ('tablecloths', 'setup_breakdown') THEN
    RAISE EXCEPTION 'Unknown prep item' USING ERRCODE = '22023';
  END IF;
  IF p_done IS NULL THEN
    RAISE EXCEPTION 'Say whether the item is done' USING ERRCODE = '22023';
  END IF;

  SELECT sm.id INTO v_staff_id
  FROM public.staff_members sm
  WHERE sm.user_id = auth.uid()
    AND sm.is_active = true;

  IF v_staff_id IS NULL THEN
    RAISE EXCEPTION 'Your staff session is not valid; sign in again' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.booking_staff_assignments a
    JOIN public.bookings b ON b.id = a.booking_id
    WHERE a.booking_id = p_booking_id
      AND a.staff_id = v_staff_id
      AND COALESCE(a.status, 'assigned') <> 'cancelled'
      AND a.response_status IS DISTINCT FROM 'rejected'
      AND (a.assignment_role IN ('Custodial', 'cleaner') OR a.assignment_type = 'cleaning')
      AND b.lifecycle_status <> 'cancelled'
      AND b.status::text <> 'cancelled'
  ) THEN
    RAISE EXCEPTION 'Only the cleaning staff assigned to this booking can mark this' USING ERRCODE = '42501';
  END IF;

  IF p_done THEN
    INSERT INTO public.booking_prep_checks (booking_id, item, done_at, done_by_staff_id)
    VALUES (p_booking_id, p_item, now(), v_staff_id)
    ON CONFLICT (booking_id, item)
      DO UPDATE SET done_at = now(), done_by_staff_id = EXCLUDED.done_by_staff_id
    RETURNING * INTO v_row;

    RETURN jsonb_build_object('item', v_row.item, 'done', true, 'done_at', v_row.done_at);
  END IF;

  DELETE FROM public.booking_prep_checks
  WHERE booking_id = p_booking_id AND item = p_item;

  RETURN jsonb_build_object('item', p_item, 'done', false, 'done_at', NULL);
END;
$$;

COMMENT ON FUNCTION public.staff_set_prep_check(uuid, text, boolean) IS
  'Cleaning staff assigned to the booking tick/untick a prep item (tablecloths, setup_breakdown). Caller from auth.uid().';

REVOKE ALL ON FUNCTION public.staff_set_prep_check(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_set_prep_check(uuid, text, boolean) TO authenticated, service_role;

-- 3. Staff detail: color, pending add-ons, prep checks -----------------------
-- Same function as 20261130180000_staff_booking_rpcs.sql plus:
--   booking.tablecloth_color, paid_addons[].tablecloth_color,
--   pending_addons (unpaid, not voided; service fields only), prep_checks.
-- Never SELECT b.* / i.*: money columns must not ride along.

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
      'tablecloth_color', b.tablecloth_color,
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
               'tablecloth_color', i.tablecloth_color,
               'bar_package', i.bar_package,
               'bar_package_label', i.bar_package_label,
               'bar_guest_count', i.bar_guest_count,
               'paid_at', i.paid_at
             ) ORDER BY i.paid_at)
      FROM public.booking_addon_invoices i
      WHERE i.booking_id = b.id
        AND i.payment_status = 'paid'
        AND i.voided_at IS NULL
    ), '[]'::jsonb),
    'pending_addons', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'package', i.package,
               'package_start_time', i.package_start_time,
               'package_end_time', i.package_end_time,
               'setup_breakdown', i.setup_breakdown,
               'tablecloths', i.tablecloths,
               'tablecloth_quantity', i.tablecloth_quantity,
               'tablecloth_color', i.tablecloth_color,
               'bar_package', i.bar_package,
               'bar_package_label', i.bar_package_label,
               'bar_guest_count', i.bar_guest_count,
               'created_at', i.created_at
             ) ORDER BY i.created_at)
      FROM public.booking_addon_invoices i
      WHERE i.booking_id = b.id
        AND i.payment_status = 'pending'
        AND i.paid_at IS NULL
        AND i.voided_at IS NULL
    ), '[]'::jsonb),
    'prep_checks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'item', pc.item,
               'done_at', pc.done_at,
               'done_by', sm.full_name
             ) ORDER BY pc.item)
      FROM public.booking_prep_checks pc
      LEFT JOIN public.staff_members sm ON sm.id = pc.done_by_staff_id
      WHERE pc.booking_id = b.id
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
  'Money-free detail of one booking for the calling staff member (auth.uid()), incl. team, paid and pending add-ons (service fields only) and prep checks. NULL if not assigned.';

REVOKE ALL ON FUNCTION public.get_staff_booking_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_staff_booking_detail(uuid) TO authenticated, service_role;


-- 4. Staff list: prep sources per booking ---------------------------------------
-- Same function as 20261130233000_staff_bookings_list_fields.sql plus a last
-- column, prep: {booking, paid_addons, pending_addons, prep_checks}, service
-- fields only (src/lib/tableclothPrep.ts prepItemsFrom reads it). RETURNS
-- TABLE changes shape: drop, recreate, restore grants. Callers read rows as
-- JSON objects, so an extra key does not break the deployed front or the app.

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
  scheduled_end_time time,
  prep jsonb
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
    m.scheduled_end_time,
    jsonb_build_object(
      'booking', jsonb_build_object(
        'tablecloths', b.tablecloths,
        'tablecloth_quantity', b.tablecloth_quantity,
        'tablecloth_color', b.tablecloth_color,
        'setup_breakdown', b.setup_breakdown
      ),
      'paid_addons', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'tablecloths', i.tablecloths,
                 'tablecloth_quantity', i.tablecloth_quantity,
                 'tablecloth_color', i.tablecloth_color,
                 'setup_breakdown', i.setup_breakdown
               ) ORDER BY i.paid_at)
        FROM public.booking_addon_invoices i
        WHERE i.booking_id = b.id
          AND i.payment_status = 'paid'
          AND i.voided_at IS NULL
      ), '[]'::jsonb),
      'pending_addons', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'tablecloths', i.tablecloths,
                 'tablecloth_quantity', i.tablecloth_quantity,
                 'tablecloth_color', i.tablecloth_color,
                 'setup_breakdown', i.setup_breakdown
               ) ORDER BY i.created_at)
        FROM public.booking_addon_invoices i
        WHERE i.booking_id = b.id
          AND i.payment_status = 'pending'
          AND i.paid_at IS NULL
          AND i.voided_at IS NULL
      ), '[]'::jsonb),
      'prep_checks', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'item', pc.item,
                 'done_at', pc.done_at,
                 'done_by', NULL
               ) ORDER BY pc.item)
        FROM public.booking_prep_checks pc
        WHERE pc.booking_id = b.id
      ), '[]'::jsonb)
    )
  FROM mine m
  JOIN public.bookings b ON b.id = m.booking_id
  WHERE b.lifecycle_status <> 'cancelled'
    AND b.status::text <> 'cancelled'
    AND (p_from IS NULL OR b.event_date >= p_from)
    AND (p_to IS NULL OR b.event_date <= p_to)
  ORDER BY b.event_date ASC, b.start_time ASC NULLS LAST;
$$;

COMMENT ON FUNCTION public.get_staff_bookings(date, date) IS
  'Money-free list of the calling staff member''s assigned bookings (auth.uid()), incl. prep sources (tablecloths, setup; service fields only). Used by the OEV Ops app and /staff.';

REVOKE ALL ON FUNCTION public.get_staff_bookings(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_staff_bookings(date, date) TO authenticated, service_role;
