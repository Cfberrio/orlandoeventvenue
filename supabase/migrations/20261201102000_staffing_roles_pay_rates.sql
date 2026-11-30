-- Staffing per booking + pay rates per assignment (decisions by Luis, 2026-11-30).
-- Idempotent. Every function below is based on the production definition read
-- with pg_get_functiondef on 2026-11-30; populate_staff_payroll_items is patched
-- in place with anchored replaces so unrelated prod changes survive.
--
--  1. bookings.required_staff_roles + bookings.no_staff_needed.
--     Backfill = the column defaults ('{}', false). With no roles and
--     no_staff_needed=false the readiness rule is EXACTLY today's rule
--     (>= 1 staff, every non-bar assignment accepted), so no live booking is
--     unblocked or blocked by this migration.
--  2. evaluate_booking_readiness: no_staff_needed -> staff not required;
--     required roles -> one accepted assignment per role; neither -> legacy.
--     No role (cleaning included) is ever required unless the admin picks it,
--     so externals never need a cleaner.
--  3. admin_set_booking_staffing RPC (admin only, audited, recomputes lifecycle).
--  4. Assignment pay: new mode 'hourly' (pay_hourly_rate + pay_label).
--     A Production assignment of an hourly producer is stamped at $50/h when
--     it is created, so the rate is confirmed at assignment time; the office
--     can change it (admin_set_assignment_pay) until the line is paid.
--  5. Assistant on "per event" can carry its own flat fee (staff hourly_rate),
--     default stays $80.
--  6. Duplicate pay: standalone jobs get the same duplicate guard as booking
--     assignments; one calculated line per assignment and category (unique
--     index); one active assignment per person per booking (unique index,
--     created only once the legacy duplicates are cleaned).

-- ---------------------------------------------------------------------------
-- 1. Staffing requirements on the booking
-- ---------------------------------------------------------------------------
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS required_staff_roles text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS no_staff_needed boolean NOT NULL DEFAULT false;

DO $c$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_staffing_requirements_check') THEN
    ALTER TABLE public.bookings ADD CONSTRAINT bookings_staffing_requirements_check CHECK (
      required_staff_roles <@ ARRAY['production', 'cleaning', 'assistant', 'bartender']::text[]
      AND NOT (no_staff_needed AND cardinality(required_staff_roles) > 0)
    );
  END IF;
END
$c$;

COMMENT ON COLUMN public.bookings.required_staff_roles IS
  'Roles that need an accepted assignment before Pre-Event Ready (production, cleaning, assistant, bartender). Empty + no_staff_needed=false = legacy rule: every assigned staff member must accept.';
COMMENT ON COLUMN public.bookings.no_staff_needed IS
  'Admin marked this event as needing no staff: staff acceptance is not required for Pre-Event Ready.';

-- Assignment role -> staffing role key. Mirrors src/lib/staffingRoles.ts.
CREATE OR REPLACE FUNCTION public._staff_role_key(p_role text, p_type text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN COALESCE(p_type, '') = 'bar_service' OR COALESCE(p_role, '') IN ('Bar Vendor', 'Bartender') THEN 'bartender'
    WHEN public._is_cleaning_assignment(p_role, p_type) THEN 'cleaning'
    WHEN COALESCE(p_role, '') = 'Production' OR COALESCE(p_type, '') = 'production' THEN 'production'
    WHEN COALESCE(p_role, '') = 'Assistant' THEN 'assistant'
    ELSE lower(COALESCE(p_role, ''))
  END;
$function$;

-- ---------------------------------------------------------------------------
-- 2. Readiness rule
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.evaluate_booking_readiness(p_booking_id uuid, p_checklist text, p_origin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_unmet jsonb := '[]'::jsonb;
  v_total int := 0;
  v_accepted int := 0;
  v_pending text[];
  v_rejected text[];
  v_roles text[];
  v_no_staff boolean;
  v_mode text;
  v_missing text[];
BEGIN
  -- p_origin is kept for the signature; since 1dfqjx6vh17 no origin is exempt.
  IF COALESCE(p_checklist, 'false') <> 'true' THEN
    v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
      'code', 'checklist_incomplete',
      'message', 'Confirmation checklist is not complete'
    ));
  END IF;

  SELECT COALESCE(b.required_staff_roles, '{}'::text[]), COALESCE(b.no_staff_needed, false)
    INTO v_roles, v_no_staff
    FROM public.bookings b
   WHERE b.id = p_booking_id;
  v_roles := COALESCE(v_roles, '{}'::text[]);
  v_no_staff := COALESCE(v_no_staff, false);
  v_mode := CASE WHEN v_no_staff THEN 'none'
                 WHEN cardinality(v_roles) > 0 THEN 'roles'
                 ELSE 'legacy' END;

  -- Counts shown in the UI and sent to GHL: every non-bar, non-cancelled assignment.
  SELECT
    count(*),
    count(*) FILTER (WHERE a.response_status = 'accepted'),
    array_agg(COALESCE(s.full_name, 'Unknown staff') || ' (' || a.assignment_role || ')' ORDER BY a.created_at)
      FILTER (WHERE COALESCE(a.response_status, 'pending') = 'pending'),
    array_agg(COALESCE(s.full_name, 'Unknown staff') || ' (' || a.assignment_role || ')' ORDER BY a.created_at)
      FILTER (WHERE a.response_status = 'rejected')
  INTO v_total, v_accepted, v_pending, v_rejected
  FROM public.booking_staff_assignments a
  LEFT JOIN public.staff_members s ON s.id = a.staff_id
  WHERE a.booking_id = p_booking_id
    AND a.status <> 'cancelled'
    AND COALESCE(a.assignment_type, '') <> 'bar_service';

  IF v_mode = 'legacy' THEN
    IF v_total = 0 THEN
      v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
        'code', 'no_staff',
        'message', 'No staff assigned'
      ));
    END IF;

    IF v_pending IS NOT NULL THEN
      v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
        'code', 'staff_pending',
        'message', 'Waiting for staff to accept: ' || array_to_string(v_pending, ', '),
        'staff', to_jsonb(v_pending)
      ));
    END IF;

    IF v_rejected IS NOT NULL THEN
      v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
        'code', 'staff_rejected',
        'message', 'Staff declined, remove or replace: ' || array_to_string(v_rejected, ', '),
        'staff', to_jsonb(v_rejected)
      ));
    END IF;

  ELSIF v_mode = 'roles' THEN
    -- One accepted assignment per required role. People in roles that are not
    -- required, and extra people in a role already covered, never block.
    WITH a AS (
      SELECT public._staff_role_key(x.assignment_role, x.assignment_type) AS role_key,
             COALESCE(x.response_status, 'pending') AS resp,
             COALESCE(s.full_name, 'Unknown staff') || ' (' || x.assignment_role || ')' AS label,
             x.created_at
        FROM public.booking_staff_assignments x
        LEFT JOIN public.staff_members s ON s.id = x.staff_id
       WHERE x.booking_id = p_booking_id
         AND x.status <> 'cancelled'
    ), open_roles AS (
      SELECT r.role_key, r.ord
        FROM unnest(v_roles) WITH ORDINALITY AS r(role_key, ord)
       WHERE NOT EXISTS (SELECT 1 FROM a WHERE a.role_key = r.role_key AND a.resp = 'accepted')
    )
    SELECT
      (SELECT array_agg(a.label ORDER BY a.created_at) FROM a JOIN open_roles o USING (role_key) WHERE a.resp = 'pending'),
      (SELECT array_agg(a.label ORDER BY a.created_at) FROM a JOIN open_roles o USING (role_key) WHERE a.resp = 'rejected'),
      (SELECT array_agg(o.role_key ORDER BY o.ord) FROM open_roles o
        WHERE NOT EXISTS (SELECT 1 FROM a WHERE a.role_key = o.role_key AND a.resp = 'pending'))
    INTO v_pending, v_rejected, v_missing;

    IF v_missing IS NOT NULL THEN
      v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
        'code', 'no_staff',
        'message', 'Assign and confirm staff for: ' ||
                   (SELECT string_agg(initcap(m), ', ') FROM unnest(v_missing) m),
        'roles', to_jsonb(v_missing)
      ));
    END IF;

    IF v_pending IS NOT NULL THEN
      v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
        'code', 'staff_pending',
        'message', 'Waiting for staff to accept: ' || array_to_string(v_pending, ', '),
        'staff', to_jsonb(v_pending)
      ));
    END IF;

    IF v_rejected IS NOT NULL THEN
      v_unmet := v_unmet || jsonb_build_array(jsonb_build_object(
        'code', 'staff_rejected',
        'message', 'Staff declined, remove or replace: ' || array_to_string(v_rejected, ', '),
        'staff', to_jsonb(v_rejected)
      ));
    END IF;
  END IF;
  -- v_mode = 'none': the admin marked the event as needing no staff.

  RETURN jsonb_build_object(
    'ready', jsonb_array_length(v_unmet) = 0,
    'staff_exempt', false,
    'staff_total', v_total,
    'staff_accepted', v_accepted,
    'staffing_mode', v_mode,
    'required_roles', to_jsonb(v_roles),
    'no_staff_needed', v_no_staff,
    'unmet', v_unmet
  );
END;
$function$;

-- Re-evaluate when the staffing requirements change (prod body + 2 conditions).
CREATE OR REPLACE FUNCTION public.trg_readiness_on_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NULL;
  END IF;
  IF NEW.pre_event_ready IS DISTINCT FROM OLD.pre_event_ready
     OR NEW.booking_origin IS DISTINCT FROM OLD.booking_origin
     OR NEW.required_staff_roles IS DISTINCT FROM OLD.required_staff_roles
     OR NEW.no_staff_needed IS DISTINCT FROM OLD.no_staff_needed
     OR (NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status
         AND NEW.lifecycle_status IN ('confirmed', 'pre_event_ready')) THEN
    PERFORM public.recompute_booking_readiness(NEW.id, 'booking_update');
  END IF;
  RETURN NULL;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Admin RPC to set the staffing requirements
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_set_booking_staffing(
  p_booking_id uuid,
  p_no_staff_needed boolean,
  p_roles text[] DEFAULT '{}'::text[]
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_allowed text[] := ARRAY['production', 'cleaning', 'assistant', 'bartender'];
  v_roles text[];
  v_bad text;
  b record;
  v jsonb;
BEGIN
  PERFORM public._assert_admin_or_service();
  IF p_no_staff_needed IS NULL THEN
    RAISE EXCEPTION 'say whether the event needs staff' USING ERRCODE = '22023';
  END IF;

  SELECT r INTO v_bad FROM unnest(COALESCE(p_roles, '{}'::text[])) r WHERE NOT (r = ANY (v_allowed)) LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'unknown staff role: %', v_bad USING ERRCODE = '22023';
  END IF;

  -- Canonical order, no duplicates. "No staff needed" clears the roles.
  IF p_no_staff_needed THEN
    v_roles := '{}'::text[];
  ELSE
    SELECT COALESCE(array_agg(r ORDER BY array_position(v_allowed, r)), '{}'::text[])
      INTO v_roles
      FROM (SELECT DISTINCT r FROM unnest(COALESCE(p_roles, '{}'::text[])) r) d;
  END IF;

  SELECT id, required_staff_roles, no_staff_needed, status, lifecycle_status
    INTO b FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found' USING ERRCODE = 'P0002';
  END IF;
  IF b.status = 'cancelled'::booking_status OR b.lifecycle_status = 'cancelled' THEN
    RAISE EXCEPTION 'booking is cancelled' USING ERRCODE = 'P0001';
  END IF;

  IF b.required_staff_roles IS DISTINCT FROM v_roles OR b.no_staff_needed IS DISTINCT FROM p_no_staff_needed THEN
    -- trg_readiness_on_booking recomputes the lifecycle in this statement.
    UPDATE public.bookings
       SET required_staff_roles = v_roles,
           no_staff_needed = p_no_staff_needed,
           updated_at = now()
     WHERE id = p_booking_id;

    INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
    VALUES (p_booking_id, 'staffing_requirements_changed', 'admin', jsonb_build_object(
      'from_roles', to_jsonb(b.required_staff_roles), 'to_roles', to_jsonb(v_roles),
      'from_no_staff_needed', b.no_staff_needed, 'to_no_staff_needed', p_no_staff_needed,
      'recorded_by', auth.uid()));
  END IF;

  v := public.booking_readiness(p_booking_id);
  RETURN v;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_set_booking_staffing(uuid, boolean, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_booking_staffing(uuid, boolean, text[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Per-assignment hourly rate and label
-- ---------------------------------------------------------------------------
ALTER TABLE public.booking_staff_assignments ADD COLUMN IF NOT EXISTS pay_hourly_rate numeric(10,2);
ALTER TABLE public.booking_staff_assignments ADD COLUMN IF NOT EXISTS pay_label text;

ALTER TABLE public.booking_staff_assignments DROP CONSTRAINT IF EXISTS booking_staff_assignments_pay_override_check;
ALTER TABLE public.booking_staff_assignments ADD CONSTRAINT booking_staff_assignments_pay_override_check CHECK (
  (pay_override_mode IS NULL AND pay_override_amount IS NULL AND pay_hourly_rate IS NULL)
  OR (pay_override_mode = 'excluded' AND pay_override_amount IS NULL AND pay_hourly_rate IS NULL AND pay_override_reason IS NOT NULL)
  OR (pay_override_mode = 'override' AND pay_override_amount >= 0 AND pay_hourly_rate IS NULL AND pay_override_reason IS NOT NULL)
  OR (pay_override_mode = 'hourly' AND pay_override_amount IS NULL AND pay_hourly_rate > 0 AND pay_hourly_rate <= 1000)
);

ALTER TABLE public.booking_staff_assignments DROP CONSTRAINT IF EXISTS booking_staff_assignments_pay_label_check;
ALTER TABLE public.booking_staff_assignments ADD CONSTRAINT booking_staff_assignments_pay_label_check
  CHECK (pay_label IS NULL OR char_length(pay_label) <= 80);

-- Boolean twin of _assert_admin_or_service().
CREATE OR REPLACE FUNCTION public._is_admin_or_service()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role text := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  );
BEGIN
  IF v_role IS NULL OR v_role = 'service_role' THEN
    RETURN true;
  END IF;
  RETURN v_role = 'authenticated' AND public.has_role(auth.uid(), 'admin'::app_role);
END;
$function$;
REVOKE ALL ON FUNCTION public._is_admin_or_service() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._is_admin_or_service() TO authenticated, service_role;

-- Guard (E-6) now also covers INSERT: the Production default rate is stamped
-- here, and only admin/service may create an assignment with its own pay.
CREATE OR REPLACE FUNCTION public.trg_guard_pay_override()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pay_type text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.pay_override_mode IS NULL AND NEW.pay_override_amount IS NULL
       AND NEW.pay_hourly_rate IS NULL AND NEW.pay_label IS NULL THEN
      -- Luis 2026-11-30: a producer on a Production job is paid $50/h unless
      -- the office sets another rate; stamped now so pay is known up front.
      IF NEW.assignment_role = 'Production' AND COALESCE(NEW.assignment_type, '') <> 'bar_service' THEN
        SELECT payroll_type INTO v_pay_type FROM public.staff_members WHERE id = NEW.staff_id;
        IF v_pay_type = 'hourly' THEN
          NEW.pay_override_mode := 'hourly';
          NEW.pay_hourly_rate := 50.00;
          NEW.pay_override_by := auth.uid();
          NEW.pay_override_at := now();
        END IF;
      END IF;
      RETURN NEW;
    END IF;
    IF COALESCE(current_setting('oev.pay_override_writer', true), '') <> 'on'
       AND NOT public._is_admin_or_service() THEN
      RAISE EXCEPTION 'only the office can set pay on an assignment' USING ERRCODE = '42501';
    END IF;
    NEW.pay_label := NULLIF(btrim(COALESCE(NEW.pay_label, '')), '');
    IF NEW.pay_override_mode IS NOT NULL THEN
      NEW.pay_override_by := COALESCE(NEW.pay_override_by, auth.uid());
      NEW.pay_override_at := COALESCE(NEW.pay_override_at, now());
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.pay_override_mode, NEW.pay_override_amount, NEW.pay_override_reason, NEW.pay_override_by, NEW.pay_override_at,
      NEW.pay_hourly_rate, NEW.pay_label)
     IS DISTINCT FROM (OLD.pay_override_mode, OLD.pay_override_amount, OLD.pay_override_reason, OLD.pay_override_by, OLD.pay_override_at,
      OLD.pay_hourly_rate, OLD.pay_label)
     AND COALESCE(current_setting('oev.pay_override_writer', true), '') <> 'on' THEN
    RAISE EXCEPTION 'pay overrides change only through admin_set_assignment_pay' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_pay_override ON public.booking_staff_assignments;
CREATE TRIGGER trg_guard_pay_override
  BEFORE INSERT OR UPDATE ON public.booking_staff_assignments
  FOR EACH ROW EXECUTE FUNCTION public.trg_guard_pay_override();

-- admin_set_assignment_pay: + mode 'hourly' (rate per hour) and a pay label.
-- Signature grows, so drop the 4-arg version first (PostgREST would see two).
DROP FUNCTION IF EXISTS public.admin_set_assignment_pay(uuid, text, numeric, text);
CREATE OR REPLACE FUNCTION public.admin_set_assignment_pay(
  p_assignment_id uuid,
  p_mode text,
  p_amount numeric DEFAULT NULL::numeric,
  p_reason text DEFAULT NULL::text,
  p_rate numeric DEFAULT NULL::numeric,
  p_label text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_a public.booking_staff_assignments%ROWTYPE;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_label text := NULLIF(btrim(COALESCE(p_label, '')), '');
  v_total numeric;
BEGIN
  PERFORM public._assert_admin_or_service();
  IF p_mode NOT IN ('computed', 'override', 'excluded', 'hourly') THEN
    RAISE EXCEPTION 'mode must be computed, override, excluded or hourly' USING ERRCODE = '22023';
  END IF;
  IF p_mode IN ('override', 'excluded') AND v_reason IS NULL THEN
    RAISE EXCEPTION 'say why the pay is changed' USING ERRCODE = '22023';
  END IF;
  IF p_mode = 'override' AND (p_amount IS NULL OR p_amount < 0 OR p_amount > 10000) THEN
    RAISE EXCEPTION 'amount must be between 0 and 10,000' USING ERRCODE = '22023';
  END IF;
  IF p_mode = 'hourly' AND (p_rate IS NULL OR p_rate <= 0 OR p_rate > 1000) THEN
    RAISE EXCEPTION 'hourly rate must be above 0 and at most 1,000' USING ERRCODE = '22023';
  END IF;
  IF v_label IS NOT NULL AND char_length(v_label) > 80 THEN
    RAISE EXCEPTION 'label must be 80 characters or less' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_a FROM public.booking_staff_assignments WHERE id = p_assignment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'assignment not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.staff_payroll_items
    WHERE assignment_id = p_assignment_id AND paid_status = 'paid' AND pay_category NOT IN ('bonus', 'deduction')
  ) THEN
    RAISE EXCEPTION 'this assignment is already paid; add a bonus or deduction instead' USING ERRCODE = 'P0001';
  END IF;
  PERFORM set_config('oev.pay_override_writer', 'on', true);
  UPDATE public.booking_staff_assignments SET
    pay_override_mode = CASE WHEN p_mode = 'computed' THEN NULL ELSE p_mode END,
    pay_override_amount = CASE WHEN p_mode = 'override' THEN round(p_amount, 2) END,
    pay_hourly_rate = CASE WHEN p_mode = 'hourly' THEN round(p_rate, 2) END,
    pay_label = CASE WHEN p_mode IN ('override', 'hourly') THEN v_label END,
    pay_override_reason = CASE WHEN p_mode = 'computed' THEN NULL ELSE v_reason END,
    pay_override_by = CASE WHEN p_mode = 'computed' THEN NULL ELSE auth.uid() END,
    pay_override_at = CASE WHEN p_mode = 'computed' THEN NULL ELSE now() END,
    updated_at = now()
  WHERE id = p_assignment_id;
  PERFORM set_config('oev.pay_override_writer', '', true);
  IF v_a.status = 'completed' THEN
    PERFORM public.populate_staff_payroll_items(p_assignment_id, false);
  END IF;
  SELECT COALESCE(sum(amount), 0) INTO v_total FROM public.staff_payroll_items WHERE assignment_id = p_assignment_id;
  IF v_a.booking_id IS NOT NULL THEN
    INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
    VALUES (v_a.booking_id, 'assignment_pay_changed', 'admin', jsonb_build_object(
      'assignment_id', p_assignment_id, 'mode', p_mode, 'amount', p_amount, 'rate', p_rate, 'label', v_label,
      'reason', v_reason, 'total_after', v_total, 'recorded_by', auth.uid()));
  END IF;
  RETURN jsonb_build_object('assignment_id', p_assignment_id, 'mode', p_mode, 'rate', p_rate, 'total', v_total);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_set_assignment_pay(uuid, text, numeric, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_assignment_pay(uuid, text, numeric, text, numeric, text) TO authenticated, service_role;

-- populate_staff_payroll_items: in-place patch of the prod body.
DO $mig$
DECLARE
  v_def text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.populate_staff_payroll_items(uuid, boolean)'::regprocedure);
  IF position('pay_hourly_rate' IN v_def) > 0 THEN
    RETURN;  -- already patched
  END IF;
  v_new := v_def;

  -- (a) mode 'hourly': same hours as hourly staff, at the assignment's rate.
  IF position($a$IF v_staff.payroll_type = 'hourly' THEN
    v_hourly_rate := COALESCE(v_staff.hourly_rate, 50.00);$a$ IN v_new) = 0 THEN
    RAISE EXCEPTION 'populate_staff_payroll_items: hourly anchor not found';
  END IF;
  v_new := replace(v_new,
    $a$IF v_staff.payroll_type = 'hourly' THEN
    v_hourly_rate := COALESCE(v_staff.hourly_rate, 50.00);$a$,
    $b$IF v_staff.payroll_type = 'hourly' OR v_assignment.pay_override_mode = 'hourly' THEN
    v_hourly_rate := CASE WHEN v_assignment.pay_override_mode = 'hourly'
                          THEN v_assignment.pay_hourly_rate
                          ELSE COALESCE(v_staff.hourly_rate, 50.00) END;$b$);

  -- (b) the office's label replaces the generic hourly description.
  IF position($a$CASE WHEN v_assignment.assignment_role = 'Bar Vendor' THEN 'Bar Vendor Services' ELSE 'Production Services' END,$a$ IN v_new) = 0 THEN
    RAISE EXCEPTION 'populate_staff_payroll_items: hourly description anchor not found';
  END IF;
  v_new := replace(v_new,
    $a$CASE WHEN v_assignment.assignment_role = 'Bar Vendor' THEN 'Bar Vendor Services' ELSE 'Production Services' END,$a$,
    $b$COALESCE(NULLIF(btrim(COALESCE(v_assignment.pay_label, '')), ''),
                 CASE WHEN v_assignment.assignment_role = 'Bar Vendor' THEN 'Bar Vendor Services' ELSE 'Production Services' END),$b$);

  -- (c) and the agreed-amount description.
  IF position($a$'Agreed amount: ' || v_assignment.pay_override_reason,$a$ IN v_new) = 0 THEN
    RAISE EXCEPTION 'populate_staff_payroll_items: override description anchor not found';
  END IF;
  v_new := replace(v_new,
    $a$'Agreed amount: ' || v_assignment.pay_override_reason,$a$,
    $b$COALESCE(NULLIF(btrim(COALESCE(v_assignment.pay_label, '')), ''), 'Agreed amount: ' || v_assignment.pay_override_reason),$b$);

  -- (d) Assistant per event: the staff member's own flat fee, else $80.
  IF v_new !~ $re$80\.00,\s+'Assistant Assignment . Flat Rate \(\$80\)'$re$ THEN
    RAISE EXCEPTION 'populate_staff_payroll_items: assistant anchor not found';
  END IF;
  v_new := regexp_replace(v_new,
    $re$80\.00,(\s+)'Assistant Assignment (.) Flat Rate \(\$80\)'$re$,
    $rp$CASE WHEN COALESCE(v_staff.hourly_rate, 0) > 0 THEN v_staff.hourly_rate ELSE 80.00 END,\1'Assistant Assignment \2 Flat Rate ($' || to_char(CASE WHEN COALESCE(v_staff.hourly_rate, 0) > 0 THEN v_staff.hourly_rate ELSE 80.00 END, 'FM999990.00') || ')'$rp$);

  EXECUTE v_new;
END
$mig$;

-- ---------------------------------------------------------------------------
-- 6. Duplicate pay
-- ---------------------------------------------------------------------------
-- The booking guard (20261113130000) stays as it was; standalone jobs
-- (booking_id NULL) now get one: same person, same day, same start = same job.
CREATE OR REPLACE FUNCTION public.trg_reject_duplicate_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_role text;
BEGIN
  IF NEW.status = 'cancelled' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.status IS DISTINCT FROM 'cancelled'
     AND NEW.booking_id IS NOT DISTINCT FROM OLD.booking_id
     AND NEW.staff_id IS NOT DISTINCT FROM OLD.staff_id
     AND (NEW.booking_id IS NOT NULL
          OR (NEW.scheduled_date IS NOT DISTINCT FROM OLD.scheduled_date
              AND NEW.scheduled_start_time IS NOT DISTINCT FROM OLD.scheduled_start_time)) THEN
    RETURN NEW;
  END IF;

  IF NEW.booking_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(
      hashtextextended(NEW.booking_id::text || ':' || NEW.staff_id::text, 0)
    );
    SELECT assignment_role INTO v_role
      FROM public.booking_staff_assignments
     WHERE booking_id = NEW.booking_id
       AND staff_id = NEW.staff_id
       AND status <> 'cancelled'
       AND id <> NEW.id
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'This staff member is already assigned to this booking (as %). One person can have only one assignment per booking; change or remove the existing one first.', v_role
        USING ERRCODE = '23505';
    END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(
      hashtextextended('standalone:' || NEW.staff_id::text || ':' || COALESCE(NEW.scheduled_date::text, ''), 0)
    );
    SELECT assignment_role INTO v_role
      FROM public.booking_staff_assignments
     WHERE booking_id IS NULL
       AND staff_id = NEW.staff_id
       AND scheduled_date IS NOT DISTINCT FROM NEW.scheduled_date
       AND scheduled_start_time IS NOT DISTINCT FROM NEW.scheduled_start_time
       AND status <> 'cancelled'
       AND id <> NEW.id
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'This staff member already has a job on % at the same start time. Edit that job or pick another time.', NEW.scheduled_date
        USING ERRCODE = '23505';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_reject_duplicate_assignment ON public.booking_staff_assignments;
CREATE TRIGGER trg_reject_duplicate_assignment
  BEFORE INSERT OR UPDATE OF booking_id, staff_id, status, scheduled_date, scheduled_start_time
  ON public.booking_staff_assignments
  FOR EACH ROW EXECUTE FUNCTION public.trg_reject_duplicate_assignment();

-- One calculated line per assignment and category (bonuses/deductions are free).
CREATE UNIQUE INDEX IF NOT EXISTS staff_payroll_items_one_calculated_line_uidx
  ON public.staff_payroll_items (assignment_id, pay_category)
  WHERE assignment_id IS NOT NULL AND pay_category NOT IN ('bonus', 'deduction');

-- One active assignment per person per booking, enforced by the table too.
-- Production still holds 3 legacy duplicates (VDGPSR, 3D7T9C, 2BSTJF); the
-- index is created once they are cancelled (re-run this block afterwards).
DO $uidx$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'booking_staff_assignments_one_per_staff_uidx') THEN
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.booking_staff_assignments
     WHERE booking_id IS NOT NULL AND status <> 'cancelled'
     GROUP BY booking_id, staff_id HAVING count(*) > 1
  ) THEN
    RAISE NOTICE 'booking_staff_assignments_one_per_staff_uidx not created: legacy duplicates still active';
    RETURN;
  END IF;
  EXECUTE 'CREATE UNIQUE INDEX booking_staff_assignments_one_per_staff_uidx
             ON public.booking_staff_assignments (booking_id, staff_id)
             WHERE booking_id IS NOT NULL AND status <> ''cancelled''';
END
$uidx$;
