-- Live Workshop production survey (ClickUp 1dfqjx6y5d8, 2026-12-07).
--
-- Problem: Live Workshop (package 'workshop', "Workshop/Streaming Package")
-- clients book without telling us what the production needs. At a recent event
-- the client never mentioned live music on the stream, moved our projector and
-- asked for Zoom faces on two screens mid-event.
--
-- What this adds:
--   1. bookings.production_survey (jsonb): the client's answers, written by
--      the booking form (anon insert, same as every other booking column)
--      only when package = 'workshop'. Shape: src/lib/productionSurvey.ts.
--   2. booking_production_reviews: the producer's answer, one row per booking:
--      can_do / cannot_do (reason) / cost per hour. Written only through
--      staff_set_production_review: Production staff assigned to the booking
--      (public._staff_role_key = 'production', same rule as staffingRoles.ts),
--      or an admin recording it for them.
--   3. get_staff_booking_detail also returns production_survey to anyone
--      assigned (no money in it) and, to Production assignees only,
--      production_review (it carries a price) and can_review_production.
--
-- Not changed: payment. The client still pays at booking; the form makes them
-- acknowledge that the final production price is confirmed by the producer.

-- 1. Survey answers -----------------------------------------------------------

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS production_survey jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_production_survey_object_check') THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT bookings_production_survey_object_check
      CHECK (production_survey IS NULL OR jsonb_typeof(production_survey) = 'object');
  END IF;
END $$;

COMMENT ON COLUMN public.bookings.production_survey IS
  'Live Workshop production survey answers (package workshop only). Shape in src/lib/productionSurvey.ts. NULL = no survey.';

-- 2. Producer review ----------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.booking_production_reviews (
  booking_id uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE CASCADE,
  decision text NOT NULL CHECK (decision IN ('can_do', 'cannot_do')),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 1000),
  cost_per_hour numeric(10,2) CHECK (cost_per_hour IS NULL OR (cost_per_hour >= 0 AND cost_per_hour <= 10000)),
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by_staff_id uuid REFERENCES public.staff_members(id) ON DELETE SET NULL,
  reviewed_by_user_id uuid,
  reviewed_by_name text,
  CONSTRAINT booking_production_reviews_reason_when_cannot
    CHECK (decision <> 'cannot_do' OR (reason IS NOT NULL AND btrim(reason) <> '')),
  CONSTRAINT booking_production_reviews_cost_when_can
    CHECK (decision <> 'can_do' OR cost_per_hour IS NOT NULL)
);

ALTER TABLE public.booking_production_reviews ENABLE ROW LEVEL SECURITY;

-- Read-only for the office. No INSERT/UPDATE/DELETE policy: writes go through
-- staff_set_production_review (SECURITY DEFINER), which checks the caller.
DROP POLICY IF EXISTS "Admin can read production reviews" ON public.booking_production_reviews;
CREATE POLICY "Admin can read production reviews"
  ON public.booking_production_reviews
  FOR SELECT TO authenticated
  USING (is_admin_or_staff(auth.uid()));

COMMENT ON TABLE public.booking_production_reviews IS
  'Producer answer to a Live Workshop production survey: can_do (cost per hour) / cannot_do (reason). One row per booking; the latest answer wins.';

CREATE OR REPLACE FUNCTION public.staff_set_production_review(
  p_booking_id uuid,
  p_decision text,
  p_reason text,
  p_cost_per_hour numeric
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin boolean;
  v_staff_id uuid;
  v_staff_name text;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_row public.booking_production_reviews%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Your session is not valid; sign in again' USING ERRCODE = '42501';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('can_do', 'cannot_do') THEN
    RAISE EXCEPTION 'Choose can do or cannot do' USING ERRCODE = '22023';
  END IF;
  IF v_reason IS NOT NULL AND char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'Reason is too long (max 1000 characters)' USING ERRCODE = '22023';
  END IF;
  IF p_decision = 'cannot_do' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'Say why it cannot be done' USING ERRCODE = '22023';
  END IF;
  IF p_decision = 'can_do' AND (p_cost_per_hour IS NULL OR p_cost_per_hour < 0 OR p_cost_per_hour > 10000) THEN
    RAISE EXCEPTION 'Cost per hour must be between 0 and 10000' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.id = p_booking_id
      AND b.production_survey IS NOT NULL
      AND b.lifecycle_status <> 'cancelled'
      AND b.status::text <> 'cancelled'
  ) THEN
    RAISE EXCEPTION 'This booking has no production survey' USING ERRCODE = '22023';
  END IF;

  v_is_admin := public.has_role(v_uid, 'admin');

  SELECT sm.id, sm.full_name INTO v_staff_id, v_staff_name
  FROM public.staff_members sm
  WHERE sm.user_id = v_uid
    AND sm.is_active = true;

  IF NOT v_is_admin AND NOT EXISTS (
    SELECT 1
    FROM public.booking_staff_assignments a
    WHERE a.booking_id = p_booking_id
      AND a.staff_id = v_staff_id
      AND public._staff_role_key(a.assignment_role, a.assignment_type) = 'production'
      AND COALESCE(a.status, 'assigned') <> 'cancelled'
      AND a.response_status IS DISTINCT FROM 'rejected'
  ) THEN
    RAISE EXCEPTION 'Only the producer assigned to this booking can answer' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.booking_production_reviews AS r (
    booking_id, decision, reason, cost_per_hour, reviewed_at,
    reviewed_by_staff_id, reviewed_by_user_id, reviewed_by_name
  )
  VALUES (
    p_booking_id, p_decision, v_reason,
    CASE WHEN p_decision = 'can_do' THEN round(p_cost_per_hour, 2) ELSE NULL END,
    now(), v_staff_id, v_uid, COALESCE(v_staff_name, CASE WHEN v_is_admin THEN 'Office' END)
  )
  ON CONFLICT (booking_id) DO UPDATE SET
    decision = EXCLUDED.decision,
    reason = EXCLUDED.reason,
    cost_per_hour = EXCLUDED.cost_per_hour,
    reviewed_at = EXCLUDED.reviewed_at,
    reviewed_by_staff_id = EXCLUDED.reviewed_by_staff_id,
    reviewed_by_user_id = EXCLUDED.reviewed_by_user_id,
    reviewed_by_name = EXCLUDED.reviewed_by_name
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'decision', v_row.decision,
    'reason', v_row.reason,
    'cost_per_hour', v_row.cost_per_hour,
    'reviewed_at', v_row.reviewed_at,
    'reviewed_by', v_row.reviewed_by_name
  );
END;
$$;

COMMENT ON FUNCTION public.staff_set_production_review(uuid, text, text, numeric) IS
  'Producer (Production assignee) or admin records can_do + cost per hour / cannot_do + reason for a Live Workshop survey. Caller from auth.uid().';

REVOKE ALL ON FUNCTION public.staff_set_production_review(uuid, text, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_set_production_review(uuid, text, text, numeric) TO authenticated, service_role;

-- 3. Staff detail: survey + review --------------------------------------------
-- Same function as 20261202120000_tablecloth_color_prep_checks.sql plus:
--   production_survey (any assignee), production_review and
--   can_review_production (Production assignees only; the review has a price).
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
  v_is_producer boolean;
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

  v_is_producer := EXISTS (
    SELECT 1
    FROM public.booking_staff_assignments a
    WHERE a.booking_id = p_booking_id
      AND a.staff_id = v_staff_id
      AND public._staff_role_key(a.assignment_role, a.assignment_type) = 'production'
      AND COALESCE(a.status, 'assigned') <> 'cancelled'
      AND a.response_status IS DISTINCT FROM 'rejected'
  );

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
    ), '[]'::jsonb),
    'production_survey', b.production_survey,
    'can_review_production', v_is_producer AND b.production_survey IS NOT NULL,
    'production_review', CASE WHEN v_is_producer THEN (
      SELECT jsonb_build_object(
               'decision', r.decision,
               'reason', r.reason,
               'cost_per_hour', r.cost_per_hour,
               'reviewed_at', r.reviewed_at,
               'reviewed_by', r.reviewed_by_name
             )
      FROM public.booking_production_reviews r
      WHERE r.booking_id = b.id
    ) END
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
  'Money-free detail of one booking for the calling staff member (auth.uid()), incl. team, paid and pending add-ons, prep checks and the Live Workshop production survey; the producer review (has a price) only for Production assignees. NULL if not assigned.';

REVOKE ALL ON FUNCTION public.get_staff_booking_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_staff_booking_detail(uuid) TO authenticated, service_role;
