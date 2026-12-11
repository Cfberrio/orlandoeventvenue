-- 2026-12 bar policy (ClickUp 1dfqjx6yzpd, Luis 2026-12-11): BYOB + required
-- OEV bartender by the hour.
--
-- Per-guest bar packages are retired. Guests may bring their own beer, wine or
-- liquor; if alcohol is served an OEV bartender must be booked ($99/hour,
-- 2-hour minimum, inside the reservation window). Optional Bar Setup is $99
-- flat. Legacy bar_* columns and the bar package functions stay untouched so
-- old bookings, invoices and reports keep working; new code writes
-- bar_package = 'none'.
--
-- APPLY ORDER: this migration BEFORE publishing the code that writes the new
-- columns (booking page, create-checkout, update-booking-services,
-- create-addon-invoice, stripe-webhook). Then 20261211120100 (copy) and
-- 20261211120200 (payroll hours). NOT APPLIED by the author.
--
-- Idempotent: safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. bookings: alcohol / bartender / bar setup
-- ---------------------------------------------------------------------------
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS alcohol_served boolean NOT NULL DEFAULT false;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS bartender_start_time time;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS bartender_end_time time;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS bartender_cost numeric NOT NULL DEFAULT 0;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS bar_setup boolean NOT NULL DEFAULT false;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS bar_setup_cost numeric NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.bookings.alcohol_served IS
  'Alcohol is served at the event: an OEV bartender is required (bartender_start_time..bartender_end_time, 2-hour minimum, inside the reservation). 2026-12 bar policy.';
COMMENT ON COLUMN public.bookings.bartender_cost IS
  'OEV bartender hours x venue_pricing.bartender, part of total_amount (the "bar" price line).';
COMMENT ON COLUMN public.bookings.bar_setup_cost IS
  'Bar Setup flat price (venue_pricing.bar_setup), part of total_amount (the "bar" price line).';

-- Alcohol served without bartender hours (or under 2 hours) can never be stored.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_bartender_hours_check') THEN
    ALTER TABLE public.bookings ADD CONSTRAINT bookings_bartender_hours_check CHECK (
      NOT alcohol_served
      OR (bartender_start_time IS NOT NULL AND bartender_end_time IS NOT NULL
          AND bartender_end_time - bartender_start_time >= interval '2 hours')
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_bar_costs_nonneg_check') THEN
    ALTER TABLE public.bookings ADD CONSTRAINT bookings_bar_costs_nonneg_check
      CHECK (bartender_cost >= 0 AND bar_setup_cost >= 0);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Add-on invoices can sell bartender hours and Bar Setup
-- ---------------------------------------------------------------------------
ALTER TABLE public.booking_addon_invoices ADD COLUMN IF NOT EXISTS bartender_start_time time;
ALTER TABLE public.booking_addon_invoices ADD COLUMN IF NOT EXISTS bartender_end_time time;
ALTER TABLE public.booking_addon_invoices ADD COLUMN IF NOT EXISTS bartender_cost numeric NOT NULL DEFAULT 0;
ALTER TABLE public.booking_addon_invoices ADD COLUMN IF NOT EXISTS bar_setup boolean NOT NULL DEFAULT false;
ALTER TABLE public.booking_addon_invoices ADD COLUMN IF NOT EXISTS bar_setup_cost numeric NOT NULL DEFAULT 0;

-- One live link per set of items: the bartender window and Bar Setup are
-- part of "the same items" (create-addon-invoice TWIN_FIELDS too).
DROP INDEX IF EXISTS public.booking_addon_invoices_one_active_link_uidx;
CREATE UNIQUE INDEX booking_addon_invoices_one_active_link_uidx
  ON public.booking_addon_invoices (
    booking_id,
    package,
    COALESCE(package_start_time, ''),
    COALESCE(package_end_time, ''),
    COALESCE(setup_breakdown, false),
    COALESCE(tablecloths, false),
    COALESCE(tablecloth_quantity, -1),
    COALESCE(bar_package, ''),
    COALESCE(bar_guest_count, -1),
    COALESCE(bartender_start_time::text, ''),
    COALESCE(bartender_end_time::text, ''),
    COALESCE(bar_setup, false),
    COALESCE(money_review_id::text, '')
  )
  WHERE payment_status = 'pending' AND paid_at IS NULL AND stripe_session_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. Catalog: bartender per hour, Bar Setup flat; retire per-guest packages
-- ---------------------------------------------------------------------------
INSERT INTO public.venue_pricing (category, item_key, label, description, price, price_unit, sort_order, is_active)
VALUES
  ('service', 'bartender', 'OEV Bartender',
   'Required when alcohol is served. Bring your own drinks. 2-hour minimum.', 99.00, 'per_hour', 50, true),
  ('service', 'bar_setup', 'Bar Setup',
   '2 high-top cocktail tables, 1 tall serving table/bar, a cooler or drink tubs, and serving utensils. Drinks and ice are not included.',
   99.00, 'flat', 51, true)
ON CONFLICT (item_key) DO NOTHING;

UPDATE public.venue_pricing
   SET is_active = false, updated_at = now()
 WHERE category = 'bar_service' AND is_active;

-- ---------------------------------------------------------------------------
-- 4. Staffing: alcohol served -> the Bartender role is required
-- ---------------------------------------------------------------------------
-- Stored on the booking itself so evaluate_booking_readiness, the Staff tab
-- and the reports all see the same thing (src/lib/staffingRoles.ts
-- effectiveStaffing mirrors it).
CREATE OR REPLACE FUNCTION public.trg_bookings_alcohol_requires_bartender()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF COALESCE(NEW.alcohol_served, false) THEN
    IF COALESCE(NEW.no_staff_needed, false) THEN
      NEW.no_staff_needed := false;
      NEW.required_staff_roles := '{}'::text[];
    END IF;
    IF NOT ('bartender' = ANY (COALESCE(NEW.required_staff_roles, '{}'::text[]))) THEN
      SELECT COALESCE(array_agg(r ORDER BY array_position(ARRAY['production', 'cleaning', 'assistant', 'bartender'], r)), '{}'::text[])
        INTO NEW.required_staff_roles
        FROM (SELECT DISTINCT r FROM unnest(COALESCE(NEW.required_staff_roles, '{}'::text[]) || ARRAY['bartender']) r) d;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- BEFORE trigger: trg_readiness_on_booking (AFTER UPDATE) already sees the role.
DROP TRIGGER IF EXISTS trg_a_bookings_alcohol_requires_bartender ON public.bookings;
CREATE TRIGGER trg_a_bookings_alcohol_requires_bartender
BEFORE INSERT OR UPDATE OF alcohol_served, required_staff_roles, no_staff_needed
ON public.bookings
FOR EACH ROW
EXECUTE FUNCTION public.trg_bookings_alcohol_requires_bartender();

-- ---------------------------------------------------------------------------
-- 5. Revenue lines: bartender hours and Bar Setup sold with the booking
--    (in-place patch of the live body, same technique as 20261201112000).
-- ---------------------------------------------------------------------------
DO $mig$
DECLARE
  v_def text;
  v_anchor text := $a$  IF COALESCE(v_b.discount_amount, 0) > 0 THEN$a$;
BEGIN
  v_def := pg_get_functiondef('public.populate_booking_revenue_items(uuid, boolean)'::regprocedure);
  IF position('bartender_cost' IN v_def) > 0 THEN
    RETURN;  -- already patched
  END IF;
  IF position(v_anchor IN v_def) = 0 THEN
    RAISE EXCEPTION 'populate_booking_revenue_items: discount anchor not found';
  END IF;
  v_def := replace(v_def, v_anchor, $b$  -- 2026-12 bar policy: OEV bartender hours and Bar Setup (part of the total).
  IF COALESCE(v_b.bartender_cost, 0) > 0 THEN
    v_lines := v_lines || jsonb_build_object('cat', 'bar_service', 'type', 'bartender', 'amount', v_b.bartender_cost,
      'label', 'OEV Bartender',
      'meta', jsonb_build_object('start', v_b.bartender_start_time::text, 'end', v_b.bartender_end_time::text));
  END IF;
  IF COALESCE(v_b.bar_setup_cost, 0) > 0 THEN
    v_lines := v_lines || jsonb_build_object('cat', 'bar_service', 'type', 'bar_setup', 'amount', v_b.bar_setup_cost,
      'label', 'Bar Setup');
  END IF;

$b$ || v_anchor);
  EXECUTE v_def;
END
$mig$;

-- ---------------------------------------------------------------------------
-- 6. Edit services (update-booking-services): bartender hours + Bar Setup.
--    Same functions as 20261201113000 with the bartender / Bar Setup fields
--    added to the config, the amounts, the add-up checks and the payroll
--    recalculation.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_apply_booking_services(
  p_booking_id uuid,
  p_expected_updated_at timestamptz,
  p_mode text,
  p_config jsonb,
  p_amounts jsonb,
  p_reason text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_b public.bookings%ROWTYPE;
  v_after public.bookings%ROWTYPE;
  v_pkg text := COALESCE(NULLIF(p_config->>'package', ''), 'none');
  v_ps time;
  v_pe time;
  v_setup boolean := COALESCE((p_config->>'setup_breakdown')::boolean, false);
  v_tcq integer := COALESCE((p_config->>'tablecloth_quantity')::integer, 0);
  v_tc boolean := COALESCE((p_config->>'tablecloths')::boolean, false);
  v_bar text := COALESCE(NULLIF(p_config->>'bar_package', ''), 'none');
  v_barg integer;
  -- 2026-12 bar policy (1dfqjx6yzpd): OEV bartender hours + Bar Setup.
  v_alcohol boolean := COALESCE((p_config->>'alcohol_served')::boolean, false);
  v_bs time;
  v_be time;
  v_barsetup boolean := COALESCE((p_config->>'bar_setup')::boolean, false);
  v_bt_changed boolean;
  v_setup_changed boolean;
  v_old_pkg text;
  v_old_tc boolean;
  v_old_tcq integer;
  v_pkg_changed boolean;
  v_addons_changed boolean;
  v_bar_changed boolean;
  v_unpaid boolean;
  v_delta numeric := 0;
  v_review_id uuid;
  v_staff_review_id uuid;
  v_staff jsonb;
  v_payroll integer := 0;
  v_a record;
  v_old jsonb;
  v_new jsonb;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_gross numeric;
BEGIN
  PERFORM public._assert_admin_or_service();

  IF p_mode IS NULL OR p_mode NOT IN ('unpaid_reprice', 'review') THEN
    RAISE EXCEPTION 'mode must be unpaid_reprice or review' USING ERRCODE = '22023';
  END IF;

  -- Normalise and validate the requested services.
  IF v_pkg NOT IN ('none', 'basic', 'led', 'workshop') THEN
    RAISE EXCEPTION 'unknown package %', v_pkg USING ERRCODE = '22023';
  END IF;
  IF v_pkg <> 'none' THEN
    v_ps := NULLIF(p_config->>'package_start_time', '')::time;
    v_pe := NULLIF(p_config->>'package_end_time', '')::time;
    IF v_ps IS NULL OR v_pe IS NULL THEN
      RAISE EXCEPTION 'the package needs a start and an end time' USING ERRCODE = '22023';
    END IF;
    IF v_pe <= v_ps THEN
      RAISE EXCEPTION 'the package end time must be after its start time' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF v_tcq < 0 OR v_tcq > 10 THEN
    RAISE EXCEPTION 'tablecloths must be between 0 and 10' USING ERRCODE = '22023';
  END IF;
  v_tc := v_tc AND v_tcq > 0;
  IF NOT v_tc THEN v_tcq := 0; END IF;
  IF v_bar NOT IN ('none', 'house_beer_wine', 'essential_bar', 'signature_bar', 'bespoke_bar') THEN
    RAISE EXCEPTION 'unknown bar package %', v_bar USING ERRCODE = '22023';
  END IF;
  IF v_bar <> 'none' THEN
    v_barg := NULLIF(p_config->>'bar_guest_count', '')::integer;
    IF v_barg IS NULL OR v_barg < 1 OR v_barg > 1000 THEN
      RAISE EXCEPTION 'bar service needs a guest count between 1 and 1000' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF v_alcohol THEN
    v_bs := NULLIF(p_config->>'bartender_start_time', '')::time;
    v_be := NULLIF(p_config->>'bartender_end_time', '')::time;
    IF v_bs IS NULL OR v_be IS NULL THEN
      RAISE EXCEPTION 'Choose bartender hours: alcohol can only be served by an OEV bartender.' USING ERRCODE = '22023';
    END IF;
    IF v_be - v_bs < interval '2 hours' THEN
      RAISE EXCEPTION 'Bartender hours must be at least 2 hours.' USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT * INTO v_b FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found' USING ERRCODE = 'P0002';
  END IF;
  -- Compare-and-set: the amounts were computed from exactly this row.
  IF v_b.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'the booking changed while you were editing; reload and try again' USING ERRCODE = 'P0001';
  END IF;
  IF v_b.status = 'cancelled'::booking_status OR v_b.lifecycle_status = 'cancelled' THEN
    RAISE EXCEPTION 'the booking is cancelled' USING ERRCODE = 'P0001';
  END IF;
  IF v_b.payment_status::text = 'refunded' THEN
    RAISE EXCEPTION 'the booking was refunded' USING ERRCODE = 'P0001';
  END IF;
  IF v_b.booking_origin::text <> 'website' THEN
    RAISE EXCEPTION 'only website bookings are priced from the catalog; use Configure Production for internal and external bookings'
      USING ERRCODE = 'P0001';
  END IF;

  -- Package hours stay inside the event window (OEV-9CMUGG: event 12-14,
  -- package charged 12-16).
  IF v_pkg <> 'none' AND v_b.start_time IS NOT NULL AND v_b.end_time IS NOT NULL
     AND v_b.end_time > v_b.start_time
     AND (v_ps < v_b.start_time OR v_pe > v_b.end_time) THEN
    RAISE EXCEPTION 'package hours (% - %) must be inside the event window (% - %)',
      to_char(v_ps, 'HH24:MI'), to_char(v_pe, 'HH24:MI'), to_char(v_b.start_time, 'HH24:MI'), to_char(v_b.end_time, 'HH24:MI')
      USING ERRCODE = '22023';
  END IF;

  -- Bartender hours stay inside the reservation (same rule as
  -- bartenderHoursProblem in _shared/booking-pricing.ts).
  IF v_alcohol AND (v_b.start_time IS NULL OR v_b.end_time IS NULL OR v_b.end_time <= v_b.start_time
                    OR v_bs < v_b.start_time OR v_be > v_b.end_time) THEN
    RAISE EXCEPTION 'Bartender hours must fall inside your reservation.' USING ERRCODE = '22023';
  END IF;

  v_unpaid := v_b.payment_status::text = 'pending' AND v_b.deposit_paid_at IS NULL AND v_b.balance_paid_at IS NULL;
  IF (p_mode = 'unpaid_reprice') IS DISTINCT FROM v_unpaid THEN
    RAISE EXCEPTION 'the payment state changed while you were editing; reload and try again' USING ERRCODE = 'P0001';
  END IF;
  -- A guest with a live checkout could pay the old deposit after this edit.
  IF v_unpaid AND v_b.slot_hold_until IS NOT NULL AND v_b.slot_hold_until > now() THEN
    RAISE EXCEPTION 'the guest is paying the deposit right now; try again after %',
      to_char(v_b.slot_hold_until AT TIME ZONE 'America/New_York', 'HH12:MI AM') USING ERRCODE = 'P0001';
  END IF;
  -- One open price difference at a time, otherwise two deltas would be
  -- computed against the same stored total.
  IF EXISTS (
    SELECT 1 FROM public.booking_money_reviews
    WHERE booking_id = p_booking_id AND status = 'open' AND kind IN ('services_price', 'reschedule_price')
  ) THEN
    RAISE EXCEPTION 'this booking has an open price difference; decide it first' USING ERRCODE = 'P0001';
  END IF;
  IF abs(COALESCE(v_b.total_amount, 0) - COALESCE((p_amounts->>'old_total')::numeric, -1)) > 0.01 THEN
    RAISE EXCEPTION 'the booking total changed while you were editing; reload and try again' USING ERRCODE = 'P0001';
  END IF;

  v_old_pkg := COALESCE(v_b.package::text, 'none');
  v_old_tc := COALESCE(v_b.tablecloths, false) AND COALESCE(v_b.tablecloth_quantity, 0) > 0;
  v_old_tcq := CASE WHEN v_old_tc THEN v_b.tablecloth_quantity ELSE 0 END;

  v_pkg_changed := v_pkg IS DISTINCT FROM v_old_pkg
    OR (v_pkg <> 'none' AND (v_ps IS DISTINCT FROM v_b.package_start_time OR v_pe IS DISTINCT FROM v_b.package_end_time));
  v_addons_changed := v_setup IS DISTINCT FROM COALESCE(v_b.setup_breakdown, false)
    OR v_tc IS DISTINCT FROM v_old_tc OR v_tcq IS DISTINCT FROM v_old_tcq;
  v_bar_changed := v_bar IS DISTINCT FROM COALESCE(v_b.bar_package, 'none')
    OR (v_bar <> 'none' AND v_barg IS DISTINCT FROM v_b.bar_guest_count);

  v_bt_changed := v_alcohol IS DISTINCT FROM COALESCE(v_b.alcohol_served, false)
    OR (v_alcohol AND (v_bs IS DISTINCT FROM v_b.bartender_start_time OR v_be IS DISTINCT FROM v_b.bartender_end_time));
  v_setup_changed := v_barsetup IS DISTINCT FROM COALESCE(v_b.bar_setup, false);

  IF NOT (v_pkg_changed OR v_addons_changed OR v_bar_changed OR v_bt_changed OR v_setup_changed) THEN
    RETURN jsonb_build_object('ok', true, 'changed', false);
  END IF;

  v_old := jsonb_build_object(
    'package', v_old_pkg, 'package_start_time', v_b.package_start_time::text, 'package_end_time', v_b.package_end_time::text,
    'setup_breakdown', COALESCE(v_b.setup_breakdown, false), 'tablecloths', v_old_tc, 'tablecloth_quantity', v_old_tcq,
    'bar_package', COALESCE(v_b.bar_package, 'none'), 'bar_guest_count', v_b.bar_guest_count,
    'package_cost', v_b.package_cost, 'optional_services', v_b.optional_services, 'bar_subtotal', v_b.bar_subtotal,
    'discount_amount', v_b.discount_amount, 'total_amount', v_b.total_amount,
    'deposit_amount', v_b.deposit_amount, 'balance_amount', v_b.balance_amount,
    'alcohol_served', COALESCE(v_b.alcohol_served, false),
    'bartender_start_time', v_b.bartender_start_time::text, 'bartender_end_time', v_b.bartender_end_time::text,
    'bartender_cost', v_b.bartender_cost, 'bar_setup', COALESCE(v_b.bar_setup, false), 'bar_setup_cost', v_b.bar_setup_cost);
  v_new := jsonb_build_object(
    'package', v_pkg, 'package_start_time', v_ps::text, 'package_end_time', v_pe::text,
    'setup_breakdown', v_setup, 'tablecloths', v_tc, 'tablecloth_quantity', v_tcq,
    'bar_package', v_bar, 'bar_guest_count', v_barg,
    'alcohol_served', v_alcohol, 'bartender_start_time', v_bs::text, 'bartender_end_time', v_be::text,
    'bar_setup', v_barsetup);

  UPDATE public.bookings
  SET package = v_pkg::package_type,
      package_start_time = v_ps,
      package_end_time = v_pe,
      setup_breakdown = v_setup,
      tablecloths = v_tc,
      tablecloth_quantity = v_tcq,
      alcohol_served = v_alcohol,
      bartender_start_time = v_bs,
      bartender_end_time = v_be,
      bar_setup = v_barsetup
  WHERE id = p_booking_id;

  IF v_bar_changed THEN
    -- trg_sync_booking_bar_service_fields prices the bar from the catalog.
    UPDATE public.bookings SET bar_package = v_bar, bar_guest_count = v_barg WHERE id = p_booking_id;
  END IF;

  SELECT * INTO v_after FROM public.bookings WHERE id = p_booking_id;
  IF abs(COALESCE(v_after.bar_subtotal, 0) - COALESCE((p_amounts->>'bar_subtotal')::numeric, -1)) > 0.01 THEN
    RAISE EXCEPTION 'the bar price changed while you were editing (now %); reload and try again',
      to_char(COALESCE(v_after.bar_subtotal, 0), 'FM999999990.00') USING ERRCODE = 'P0001';
  END IF;

  IF p_mode = 'unpaid_reprice' THEN
    v_gross := round(COALESCE((p_amounts->>'base_rental')::numeric, 0) + COALESCE((p_amounts->>'cleaning_fee')::numeric, 0)
      + COALESCE((p_amounts->>'package_cost')::numeric, 0) + COALESCE((p_amounts->>'optional_services')::numeric, 0)
      + COALESCE(v_after.bar_subtotal, 0) + COALESCE(v_after.taxes_fees, 0)
      + COALESCE((p_amounts->>'bartender_cost')::numeric, 0) + COALESCE((p_amounts->>'bar_setup_cost')::numeric, 0), 2);
    IF abs(v_gross - COALESCE((p_amounts->>'discount_amount')::numeric, 0) - (p_amounts->>'total_amount')::numeric) > 0.01
       OR abs((p_amounts->>'deposit_amount')::numeric + (p_amounts->>'balance_amount')::numeric - (p_amounts->>'total_amount')::numeric) > 0.01
       OR (p_amounts->>'total_amount')::numeric < 0 OR (p_amounts->>'deposit_amount')::numeric < 0 THEN
      RAISE EXCEPTION 'the new amounts do not add up; nothing was saved' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.bookings
    SET base_rental = (p_amounts->>'base_rental')::numeric,
        cleaning_fee = (p_amounts->>'cleaning_fee')::numeric,
        package_cost = (p_amounts->>'package_cost')::numeric,
        optional_services = (p_amounts->>'optional_services')::numeric,
        bartender_cost = COALESCE((p_amounts->>'bartender_cost')::numeric, 0),
        bar_setup_cost = COALESCE((p_amounts->>'bar_setup_cost')::numeric, 0),
        discount_amount = COALESCE((p_amounts->>'discount_amount')::numeric, 0),
        total_amount = (p_amounts->>'total_amount')::numeric,
        deposit_amount = (p_amounts->>'deposit_amount')::numeric,
        balance_amount = (p_amounts->>'balance_amount')::numeric
    WHERE id = p_booking_id;
    v_delta := round((p_amounts->>'total_amount')::numeric - COALESCE(v_b.total_amount, 0), 2);
  ELSE
    -- Already paid (in part or in full): the money columns stay as sold until
    -- the office decides. The bar trigger re-priced the bar columns; put the
    -- sold amount back so the stored lines keep adding up to the total.
    IF v_bar_changed THEN
      UPDATE public.bookings
      SET bar_subtotal = v_b.bar_subtotal, bar_rate_per_guest = v_b.bar_rate_per_guest
      WHERE id = p_booking_id;
    END IF;
    v_delta := round(COALESCE((p_amounts->>'delta')::numeric, 0), 2);
    IF abs(v_delta - round(COALESCE((p_amounts->>'delta_package_cost')::numeric, 0)
                        + COALESCE((p_amounts->>'delta_optional_services')::numeric, 0)
                        + COALESCE((p_amounts->>'delta_bar_subtotal')::numeric, 0)
                        + COALESCE((p_amounts->>'delta_bartender_cost')::numeric, 0)
                        + COALESCE((p_amounts->>'delta_bar_setup_cost')::numeric, 0)
                        - COALESCE((p_amounts->>'delta_discount')::numeric, 0), 2)) > 0.01 THEN
      RAISE EXCEPTION 'the price difference does not add up; nothing was saved' USING ERRCODE = 'P0001';
    END IF;
    IF abs(v_delta) >= 0.01 THEN
      INSERT INTO public.booking_money_reviews (booking_id, kind, details)
      VALUES (p_booking_id, 'services_price', p_amounts || jsonb_build_object(
        'delta', v_delta,
        'stored_total', v_b.total_amount,
        'old_values', v_old,
        'new_values', v_new,
        'reason', v_reason,
        'actor_id', p_actor_id))
      RETURNING id INTO v_review_id;
    ELSE
      PERFORM public._services_settle_basis(p_booking_id, v_b.package_cost);
    END IF;
  END IF;

  -- Production pay derived from the package window (and bartender pay from
  -- the bartender window): recalculate the lines not paid yet; flag everyone
  -- for review.
  IF v_pkg_changed OR v_bt_changed THEN
    FOR v_a IN
      SELECT a.id
      FROM public.booking_staff_assignments a
      WHERE a.booking_id = p_booking_id
        AND COALESCE(a.status, '') <> 'cancelled'
        AND COALESCE(a.response_status, 'pending') <> 'rejected'
        AND COALESCE(a.hours_worked, 0) = 0
        AND (a.scheduled_start_time IS NULL OR a.scheduled_end_time IS NULL)
        AND EXISTS (SELECT 1 FROM public.staff_payroll_items p
                    WHERE p.assignment_id = a.id AND p.pay_category NOT IN ('bonus', 'deduction'))
        AND NOT EXISTS (SELECT 1 FROM public.staff_payroll_items p
                        WHERE p.assignment_id = a.id AND p.pay_category NOT IN ('bonus', 'deduction')
                          AND p.paid_status = 'paid')
    LOOP
      PERFORM public.populate_staff_payroll_items(v_a.id, false);
      v_payroll := v_payroll + 1;
    END LOOP;

    SELECT jsonb_agg(jsonb_build_object(
             'assignment_id', a.id,
             'staff_id', a.staff_id,
             'staff_name', s.full_name,
             'role', a.assignment_role,
             'response_status', a.response_status,
             'scheduled_start_time', a.scheduled_start_time::text,
             'scheduled_end_time', a.scheduled_end_time::text,
             'outside_new_window', (
               v_ps IS NOT NULL AND a.scheduled_start_time IS NOT NULL AND a.scheduled_end_time IS NOT NULL
               AND (a.scheduled_start_time < v_ps OR a.scheduled_end_time > v_pe)
             )
           ) ORDER BY a.created_at)
    INTO v_staff
    FROM public.booking_staff_assignments a
    LEFT JOIN public.staff_members s ON s.id = a.staff_id
    WHERE a.booking_id = p_booking_id
      AND COALESCE(a.status, '') NOT IN ('cancelled', 'completed')
      AND COALESCE(a.response_status, 'pending') <> 'rejected';

    IF v_staff IS NOT NULL THEN
      UPDATE public.booking_money_reviews
      SET status = 'superseded', resolved_at = now()
      WHERE booking_id = p_booking_id AND kind = 'staff_hours' AND status = 'open';
      INSERT INTO public.booking_money_reviews (booking_id, kind, details)
      VALUES (p_booking_id, 'staff_hours', jsonb_build_object(
        'source', 'services_change',
        'assignments', v_staff,
        'old_package', v_old_pkg,
        'new_package', v_pkg,
        'old_package_window', jsonb_build_object('start', v_b.package_start_time::text, 'end', v_b.package_end_time::text),
        'new_package_window', jsonb_build_object('start', v_ps::text, 'end', v_pe::text),
        'old_bartender_window', jsonb_build_object('start', v_b.bartender_start_time::text, 'end', v_b.bartender_end_time::text),
        'new_bartender_window', jsonb_build_object('start', v_bs::text, 'end', v_be::text),
        'payroll_recalculated', v_payroll))
      RETURNING id INTO v_staff_review_id;
    END IF;
  END IF;

  INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
  VALUES (p_booking_id, 'services_changed', 'admin', jsonb_build_object(
    'mode', p_mode,
    'old_values', v_old,
    'new_values', v_new,
    'delta', v_delta,
    'price_review_id', v_review_id,
    'staff_review_id', v_staff_review_id,
    'payroll_recalculated', v_payroll,
    'reason', v_reason,
    'recorded_by', p_actor_id));

  RETURN jsonb_build_object(
    'ok', true,
    'changed', true,
    'mode', p_mode,
    'delta', v_delta,
    'price_review_id', v_review_id,
    'staff_review_id', v_staff_review_id,
    'payroll_recalculated', v_payroll);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_apply_booking_services(uuid, timestamptz, text, jsonb, jsonb, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_apply_booking_services(uuid, timestamptz, text, jsonb, jsonb, text, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_resolve_services_price(
  p_review_id uuid,
  p_decision text,
  p_reference text DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_review public.booking_money_reviews%ROWTYPE;
  v_b public.bookings%ROWTYPE;
  v_delta numeric;
  v_new_balance numeric;
  v_reference text := NULLIF(btrim(COALESCE(p_reference, '')), '');
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_actor uuid := auth.uid();
  v_actor_email text;
  v_details jsonb;
  v_link_job boolean := false;
BEGIN
  PERFORM public._assert_admin_or_service();

  IF p_decision IS NULL OR p_decision NOT IN ('apply_to_balance', 'charged_separately', 'refunded_separately', 'waived') THEN
    RAISE EXCEPTION 'decision must be apply_to_balance, charged_separately, refunded_separately or waived'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_review FROM public.booking_money_reviews WHERE id = p_review_id;
  IF NOT FOUND OR v_review.kind <> 'services_price' THEN
    RAISE EXCEPTION 'services price review not found' USING ERRCODE = 'P0002';
  END IF;

  -- Lock order: booking, then review.
  SELECT * INTO v_b FROM public.bookings WHERE id = v_review.booking_id FOR UPDATE;
  SELECT * INTO v_review FROM public.booking_money_reviews WHERE id = p_review_id FOR UPDATE;
  IF v_review.status <> 'open' THEN
    RAISE EXCEPTION 'this price difference is already %; reload the page', v_review.status USING ERRCODE = 'P0001';
  END IF;
  IF v_b.status = 'cancelled'::booking_status OR v_b.lifecycle_status = 'cancelled' THEN
    RAISE EXCEPTION 'booking is cancelled; use the refund decision instead' USING ERRCODE = 'P0001';
  END IF;

  v_delta := (v_review.details->>'delta')::numeric;

  IF p_decision = 'apply_to_balance' THEN
    IF abs(COALESCE(v_b.total_amount, 0) - (v_review.details->>'stored_total')::numeric) > 0.01 THEN
      RAISE EXCEPTION 'the booking total changed since this difference was computed; charge, refund or waive it instead'
        USING ERRCODE = 'P0001';
    END IF;
    IF v_b.deposit_paid_at IS NULL THEN
      RAISE EXCEPTION 'the deposit is not paid yet; the balance cannot absorb a price change' USING ERRCODE = 'P0001';
    END IF;
    IF v_b.balance_paid_at IS NOT NULL THEN
      RAISE EXCEPTION 'the balance is already paid; charge or refund the difference separately' USING ERRCODE = 'P0001';
    END IF;
    IF v_b.balance_link_expires_at IS NOT NULL AND v_b.balance_link_expires_at > now() THEN
      RAISE EXCEPTION 'a balance payment link for the old amount is live until %; apply after it expires or charge/refund separately',
        to_char(v_b.balance_link_expires_at AT TIME ZONE 'America/New_York', 'Mon DD HH12:MI AM')
        USING ERRCODE = 'P0001';
    END IF;
    v_new_balance := round(COALESCE(v_b.balance_amount, 0) + v_delta, 2);
    IF v_new_balance < 0 THEN
      RAISE EXCEPTION 'the reduction (%) is larger than the unpaid balance (%); refund the rest separately',
        to_char(-v_delta, 'FM999999990.00'), to_char(COALESCE(v_b.balance_amount, 0), 'FM999999990.00')
        USING ERRCODE = 'P0001';
    END IF;

    -- Increments, not absolutes: anything settled outside the booking stays out.
    UPDATE public.bookings
    SET package_cost = COALESCE(package_cost, 0) + COALESCE((v_review.details->>'delta_package_cost')::numeric, 0),
        optional_services = COALESCE(optional_services, 0) + COALESCE((v_review.details->>'delta_optional_services')::numeric, 0),
        bar_subtotal = COALESCE(bar_subtotal, 0) + COALESCE((v_review.details->>'delta_bar_subtotal')::numeric, 0),
        bartender_cost = COALESCE(bartender_cost, 0) + COALESCE((v_review.details->>'delta_bartender_cost')::numeric, 0),
        bar_setup_cost = COALESCE(bar_setup_cost, 0) + COALESCE((v_review.details->>'delta_bar_setup_cost')::numeric, 0),
        bar_rate_per_guest = CASE WHEN COALESCE(bar_package, 'none') = 'none' THEN 0
                                  ELSE COALESCE((v_review.details->>'bar_rate_per_guest')::numeric, bar_rate_per_guest) END,
        discount_amount = COALESCE(discount_amount, 0) + COALESCE((v_review.details->>'delta_discount')::numeric, 0),
        total_amount = COALESCE(total_amount, 0) + v_delta,
        balance_amount = v_new_balance,
        balance_payment_url = NULL,
        balance_link_expires_at = NULL,
        updated_at = now()
    WHERE id = v_b.id;

    -- A reduction that uses up the whole balance: nothing is left to collect.
    IF v_new_balance = 0 THEN
      UPDATE public.bookings SET payment_status = 'fully_paid' WHERE id = v_b.id;
      UPDATE public.scheduled_jobs
      SET status = 'cancelled', last_error = 'balance_zero_after_services_change', updated_at = now()
      WHERE booking_id = v_b.id
        AND (job_type LIKE 'balance%' OR job_type = 'create_balance_payment_link')
        AND status = 'pending';
    END IF;

    PERFORM public.populate_booking_revenue_items(v_b.id, false);

    -- create-balance-payment-link refuses a balance that differs from the
    -- latest price snapshot, so the approved change is recorded as one.
    INSERT INTO public.booking_price_snapshots (
      booking_id, reason, coupon_id, discount_code, discount_type, discount_value, discount_applies_to,
      discount_amount, gross_subtotal, total_amount, deposit_amount, balance_amount,
      processing_fee_pct, deposit_fee, deposit_total_charged, note, created_by)
    SELECT b.id, 'admin_correction', s.coupon_id, b.discount_code, s.discount_type, s.discount_value, s.discount_applies_to,
           COALESCE(b.discount_amount, 0), COALESCE(b.total_amount, 0) + COALESCE(b.discount_amount, 0), b.total_amount,
           b.deposit_amount, b.balance_amount,
           s.processing_fee_pct, b.deposit_fee, b.deposit_total_charged,
           'services price review ' || p_review_id::text, COALESCE(v_actor::text, 'admin')
    FROM public.bookings b
    LEFT JOIN LATERAL (
      SELECT * FROM public.booking_price_snapshots ps WHERE ps.booking_id = b.id ORDER BY ps.created_at DESC LIMIT 1
    ) s ON true
    WHERE b.id = v_b.id;

    IF v_new_balance > 0 AND NOT EXISTS (
      SELECT 1 FROM public.scheduled_jobs
      WHERE booking_id = v_b.id
        AND job_type IN ('balance_retry_1', 'balance_retry_2', 'balance_retry_3', 'create_balance_payment_link')
        AND status IN ('pending', 'processing')
    ) THEN
      INSERT INTO public.scheduled_jobs (job_type, booking_id, run_at, status)
      VALUES ('create_balance_payment_link', v_b.id,
              greatest(now(), ((v_b.event_date - 15) + time '09:00') AT TIME ZONE 'America/New_York'),
              'pending');
      v_link_job := true;
    END IF;
  ELSIF p_decision = 'charged_separately' THEN
    IF v_delta <= 0 THEN
      RAISE EXCEPTION 'nothing to charge: the new services cost less' USING ERRCODE = 'P0001';
    END IF;
    IF v_reference IS NULL THEN
      RAISE EXCEPTION 'add the invoice number or payment reference (or use "Send add-on invoice")' USING ERRCODE = '22023';
    END IF;
  ELSIF p_decision = 'refunded_separately' THEN
    IF v_delta >= 0 THEN
      RAISE EXCEPTION 'nothing to refund: the new services cost more' USING ERRCODE = 'P0001';
    END IF;
    IF v_reference IS NULL THEN
      RAISE EXCEPTION 'add the refund reference (Stripe refund id, Zelle confirmation, check #)' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF v_note IS NULL THEN
      RAISE EXCEPTION 'say why the difference is waived' USING ERRCODE = '22023';
    END IF;
  END IF;

  PERFORM public._services_settle_basis(v_b.id, (v_review.details->>'package_cost')::numeric);

  IF v_actor IS NOT NULL THEN
    SELECT email INTO v_actor_email FROM auth.users WHERE id = v_actor;
  END IF;
  v_details := jsonb_build_object(
    'delta', v_delta,
    'reference', v_reference,
    'note', v_note,
    'new_balance', v_new_balance,
    'balance_link_job_queued', v_link_job,
    'recorded_by_email', v_actor_email);

  UPDATE public.booking_money_reviews
  SET status = 'resolved', decision = p_decision, decision_details = v_details,
      resolved_at = now(), resolved_by = v_actor
  WHERE id = p_review_id;

  INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
  VALUES (v_b.id, 'services_price_resolved', 'admin',
          v_details || jsonb_build_object('review_id', p_review_id, 'decision', p_decision, 'recorded_by', v_actor));

  RETURN jsonb_build_object('review_id', p_review_id, 'decision', p_decision, 'delta', v_delta, 'new_balance', v_new_balance);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_resolve_services_price(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_resolve_services_price(uuid, text, text, text) TO authenticated, service_role;
