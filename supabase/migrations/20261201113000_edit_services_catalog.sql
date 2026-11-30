-- E-1 / E-2 (ClickUp 86e40ach2, Luis 2026-11-30 "build both").
--
-- E-2: the services catalog (venue_pricing) is edited from the admin Pricing
-- page through one validated writer, admin_update_catalog_item, with an audit
-- row per change. Bar package labels now come from the catalog too, so a
-- renamed package reaches the guest, the booking row and the invoices.
--
-- E-1: the office can change a website booking's package, package hours,
-- setup, tablecloths and bar after it was booked. The price is computed by
-- the edge function update-booking-services with the shared calculator
-- (_shared/booking-pricing.ts); this file only stores the result atomically:
--   * unpaid website booking  -> amounts replaced (create-checkout re-checks
--                                them against the live catalog anyway);
--   * anything already paid   -> the services change now, the money does not.
--                                A booking_money_reviews row ('services_price')
--                                holds the difference until the office decides:
--                                adjust the unpaid balance, charge it with an
--                                add-on invoice, record a refund done
--                                elsewhere, or waive it. Nothing is charged or
--                                refunded automatically (same rule as Luis D8
--                                for reschedules).
-- Production pay that is derived from the package window is recalculated
-- while still unpaid, and staff are flagged for review.
--
-- Idempotent: safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. Review kind and add-on invoice adjustment lines
-- ---------------------------------------------------------------------------
ALTER TABLE public.booking_money_reviews DROP CONSTRAINT IF EXISTS booking_money_reviews_kind_check;
ALTER TABLE public.booking_money_reviews ADD CONSTRAINT booking_money_reviews_kind_check
  CHECK (kind IN ('refund', 'reschedule_price', 'staff_hours', 'services_price'));

ALTER TABLE public.booking_addon_invoices ADD COLUMN IF NOT EXISTS adjustment_amount numeric(10,2);
ALTER TABLE public.booking_addon_invoices ADD COLUMN IF NOT EXISTS adjustment_label text;
ALTER TABLE public.booking_addon_invoices ADD COLUMN IF NOT EXISTS money_review_id uuid
  REFERENCES public.booking_money_reviews(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_addon_invoices_adjustment_check') THEN
    ALTER TABLE public.booking_addon_invoices ADD CONSTRAINT booking_addon_invoices_adjustment_check
      CHECK (
        (adjustment_amount IS NULL AND money_review_id IS NULL)
        OR (adjustment_amount > 0 AND money_review_id IS NOT NULL)
      );
  END IF;
END $$;

-- One add-on invoice per services review.
CREATE UNIQUE INDEX IF NOT EXISTS booking_addon_invoices_one_per_review_uidx
  ON public.booking_addon_invoices (money_review_id) WHERE money_review_id IS NOT NULL;

-- One live link per set of items: adjustment invoices all carry the same
-- item columns (none/false/0), so the review id is part of the key. Without it
-- a second services difference could never get a payment link while the first
-- one is unpaid. Existing rows have money_review_id NULL: same uniqueness.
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
    COALESCE(money_review_id::text, '')
  )
  WHERE payment_status = 'pending' AND paid_at IS NULL AND stripe_session_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. Catalog: labels from venue_pricing, one validated writer, audit trail
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_bar_package_label(p_package text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT NULLIF(btrim(vp.label), '') FROM public.venue_pricing vp
      WHERE vp.item_key = p_package AND vp.category = 'bar_service'
      LIMIT 1),
    CASE p_package
      WHEN 'house_beer_wine' THEN 'House Beer & Wine'
      WHEN 'essential_bar'   THEN 'Essential Bar'
      WHEN 'signature_bar'   THEN 'Signature Bar'
      WHEN 'bespoke_bar'     THEN 'Bespoke Bar'
      ELSE NULL
    END
  );
$function$;

CREATE TABLE IF NOT EXISTS public.venue_pricing_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_key text NOT NULL,
  old_values jsonb NOT NULL,
  new_values jsonb NOT NULL,
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.venue_pricing_changes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read pricing changes" ON public.venue_pricing_changes;
CREATE POLICY "Admins read pricing changes" ON public.venue_pricing_changes
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'::app_role));
REVOKE ALL ON public.venue_pricing_changes FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.venue_pricing_changes FROM authenticated;
GRANT SELECT ON public.venue_pricing_changes TO authenticated;

-- The only writer of venue_pricing from the admin panel. Key, category and
-- unit are fixed: the price calculator, create-checkout and
-- create-addon-invoice only know the existing keys, so a renamed key or a new
-- unit would silently stop being charged.
CREATE OR REPLACE FUNCTION public.admin_update_catalog_item(
  p_item_key text,
  p_label text,
  p_description text,
  p_price numeric,
  p_extra_fee numeric,
  p_is_active boolean,
  p_sort_order integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_row public.venue_pricing%ROWTYPE;
  v_new public.venue_pricing%ROWTYPE;
  v_label text := btrim(COALESCE(p_label, ''));
  v_description text := NULLIF(btrim(COALESCE(p_description, '')), '');
BEGIN
  PERFORM public._assert_admin_or_service();

  SELECT * INTO v_row FROM public.venue_pricing WHERE item_key = p_item_key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'pricing item % not found', p_item_key USING ERRCODE = 'P0002';
  END IF;

  IF v_label = '' OR length(v_label) > 120 THEN
    RAISE EXCEPTION 'label is required (up to 120 characters)' USING ERRCODE = '22023';
  END IF;
  IF v_description IS NOT NULL AND length(v_description) > 500 THEN
    RAISE EXCEPTION 'description is too long (up to 500 characters)' USING ERRCODE = '22023';
  END IF;
  IF p_price IS NULL OR p_price < 0 OR p_price > 100000 THEN
    RAISE EXCEPTION 'price must be between 0 and 100000' USING ERRCODE = '22023';
  END IF;
  IF p_price <> round(p_price, 2) THEN
    RAISE EXCEPTION 'price can have at most 2 decimals' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_extra_fee, 0) < 0 OR COALESCE(p_extra_fee, 0) > 100000 OR COALESCE(p_extra_fee, 0) <> round(COALESCE(p_extra_fee, 0), 2) THEN
    RAISE EXCEPTION 'extra fee must be between 0 and 100000 with at most 2 decimals' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_sort_order, 0) < 0 THEN
    RAISE EXCEPTION 'sort order cannot be negative' USING ERRCODE = '22023';
  END IF;
  IF v_row.item_key = 'deposit_percentage' AND (p_price < 1 OR p_price > 100) THEN
    RAISE EXCEPTION 'deposit percentage must be between 1 and 100' USING ERRCODE = '22023';
  END IF;
  IF v_row.item_key = 'processing_fee' AND p_price > 10 THEN
    RAISE EXCEPTION 'processing fee must be 10%% or less' USING ERRCODE = '22023';
  END IF;
  -- Every booking needs these; turning one off would block every checkout.
  IF NOT COALESCE(p_is_active, false)
     AND v_row.item_key IN ('hourly_rate', 'daily_rate', 'cleaning_fee', 'deposit_percentage', 'processing_fee') THEN
    RAISE EXCEPTION '% is needed by every booking and cannot be turned off; change its price instead', v_row.label
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.venue_pricing
  SET label = v_label,
      description = v_description,
      price = p_price,
      extra_fee = COALESCE(p_extra_fee, 0),
      is_active = COALESCE(p_is_active, false),
      sort_order = COALESCE(p_sort_order, 0),
      updated_at = now()
  WHERE id = v_row.id
  RETURNING * INTO v_new;

  INSERT INTO public.venue_pricing_changes (item_key, old_values, new_values, changed_by)
  VALUES (
    v_row.item_key,
    jsonb_build_object('label', v_row.label, 'description', v_row.description, 'price', v_row.price,
                       'extra_fee', v_row.extra_fee, 'is_active', v_row.is_active, 'sort_order', v_row.sort_order),
    jsonb_build_object('label', v_new.label, 'description', v_new.description, 'price', v_new.price,
                       'extra_fee', v_new.extra_fee, 'is_active', v_new.is_active, 'sort_order', v_new.sort_order),
    auth.uid()
  );

  RETURN jsonb_build_object('item_key', v_new.item_key, 'label', v_new.label, 'price', v_new.price,
                            'extra_fee', v_new.extra_fee, 'is_active', v_new.is_active);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_catalog_item(text, text, text, numeric, numeric, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_catalog_item(text, text, text, numeric, numeric, boolean, integer) TO authenticated, service_role;

-- Direct writes from the browser are closed; reads stay public (the booking
-- page reads the catalog).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.venue_pricing FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. E-1 helpers
-- ---------------------------------------------------------------------------

-- Keep the reschedule price basis in step with a services change: the next
-- reschedule prices the package from the window and line agreed here.
CREATE OR REPLACE FUNCTION public._services_settle_basis(p_booking_id uuid, p_package_cost numeric)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_b public.bookings%ROWTYPE;
  v_hours numeric;
BEGIN
  SELECT * INTO v_b FROM public.bookings WHERE id = p_booking_id;
  v_hours := CASE WHEN COALESCE(v_b.package::text, 'none') <> 'none'
                  THEN public._hours_between(v_b.package_start_time, v_b.package_end_time) END;
  UPDATE public.booking_price_basis
  SET priced_package_start_time = CASE WHEN COALESCE(v_b.package::text, 'none') <> 'none' THEN v_b.package_start_time END,
      priced_package_end_time = CASE WHEN COALESCE(v_b.package::text, 'none') <> 'none' THEN v_b.package_end_time END,
      package_rate = CASE WHEN v_hours > 0 THEN COALESCE(p_package_cost, 0) / v_hours END,
      updated_at = now()
  WHERE booking_id = p_booking_id;
END;
$function$;

REVOKE ALL ON FUNCTION public._services_settle_basis(uuid, numeric) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. E-1: apply a services change (called by update-booking-services only)
-- ---------------------------------------------------------------------------
-- p_config:  package, package_start_time, package_end_time, setup_breakdown,
--            tablecloths, tablecloth_quantity, bar_package, bar_guest_count.
-- p_amounts: computed by the edge function with the shared calculator.
--   mode 'unpaid_reprice': base_rental, cleaning_fee, package_cost,
--            optional_services, bar_subtotal, discount_amount, total_amount,
--            deposit_amount, balance_amount, old_total.
--   mode 'review': old_total, new_total, delta, delta_package_cost,
--            delta_optional_services, delta_bar_subtotal, delta_discount,
--            package_cost, optional_services, bar_subtotal,
--            bar_rate_per_guest, discount_amount (+ display lines).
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

  IF NOT (v_pkg_changed OR v_addons_changed OR v_bar_changed) THEN
    RETURN jsonb_build_object('ok', true, 'changed', false);
  END IF;

  v_old := jsonb_build_object(
    'package', v_old_pkg, 'package_start_time', v_b.package_start_time::text, 'package_end_time', v_b.package_end_time::text,
    'setup_breakdown', COALESCE(v_b.setup_breakdown, false), 'tablecloths', v_old_tc, 'tablecloth_quantity', v_old_tcq,
    'bar_package', COALESCE(v_b.bar_package, 'none'), 'bar_guest_count', v_b.bar_guest_count,
    'package_cost', v_b.package_cost, 'optional_services', v_b.optional_services, 'bar_subtotal', v_b.bar_subtotal,
    'discount_amount', v_b.discount_amount, 'total_amount', v_b.total_amount,
    'deposit_amount', v_b.deposit_amount, 'balance_amount', v_b.balance_amount);
  v_new := jsonb_build_object(
    'package', v_pkg, 'package_start_time', v_ps::text, 'package_end_time', v_pe::text,
    'setup_breakdown', v_setup, 'tablecloths', v_tc, 'tablecloth_quantity', v_tcq,
    'bar_package', v_bar, 'bar_guest_count', v_barg);

  UPDATE public.bookings
  SET package = v_pkg::package_type,
      package_start_time = v_ps,
      package_end_time = v_pe,
      setup_breakdown = v_setup,
      tablecloths = v_tc,
      tablecloth_quantity = v_tcq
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
      + COALESCE(v_after.bar_subtotal, 0) + COALESCE(v_after.taxes_fees, 0), 2);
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

  -- Production pay derived from the package window: recalculate the lines not
  -- paid yet; flag everyone for review.
  IF v_pkg_changed THEN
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

-- ---------------------------------------------------------------------------
-- 5. E-1: the office's answer to a services price difference
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 6. E-1: charge the difference with an add-on invoice (one generic line).
--    The row is created and the review resolved in one transaction; the
--    browser then calls create-addon-invoice with the returned id, which
--    re-checks the amount against this review before creating the link.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_create_services_invoice(p_review_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_review public.booking_money_reviews%ROWTYPE;
  v_b public.bookings%ROWTYPE;
  v_delta numeric;
  v_invoice_id uuid;
  v_actor uuid := auth.uid();
  v_actor_email text;
  v_label text;
  v_details jsonb;
BEGIN
  PERFORM public._assert_admin_or_service();

  SELECT * INTO v_review FROM public.booking_money_reviews WHERE id = p_review_id;
  IF NOT FOUND OR v_review.kind <> 'services_price' THEN
    RAISE EXCEPTION 'services price review not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_b FROM public.bookings WHERE id = v_review.booking_id FOR UPDATE;
  SELECT * INTO v_review FROM public.booking_money_reviews WHERE id = p_review_id FOR UPDATE;
  IF v_review.status <> 'open' THEN
    RAISE EXCEPTION 'this price difference is already %; reload the page', v_review.status USING ERRCODE = 'P0001';
  END IF;
  IF v_b.status = 'cancelled'::booking_status OR v_b.lifecycle_status = 'cancelled' THEN
    RAISE EXCEPTION 'booking is cancelled' USING ERRCODE = 'P0001';
  END IF;

  v_delta := round((v_review.details->>'delta')::numeric, 2);
  IF v_delta < 0.50 THEN
    RAISE EXCEPTION 'an add-on invoice needs at least $0.50 to charge (difference is %)', to_char(v_delta, 'FM999999990.00')
      USING ERRCODE = 'P0001';
  END IF;

  v_label := 'Service changes for ' || COALESCE(v_b.reservation_number, 'your booking');

  INSERT INTO public.booking_addon_invoices (
    booking_id, package, package_cost, setup_breakdown, tablecloths, tablecloth_quantity,
    optional_services_cost, total_amount, payment_status, created_by, bar_package,
    adjustment_amount, adjustment_label, money_review_id)
  VALUES (
    v_b.id, 'none', 0, false, false, 0,
    0, v_delta, 'pending', v_actor, 'none',
    v_delta, v_label, p_review_id)
  RETURNING id INTO v_invoice_id;

  PERFORM public._services_settle_basis(v_b.id, (v_review.details->>'package_cost')::numeric);

  IF v_actor IS NOT NULL THEN
    SELECT email INTO v_actor_email FROM auth.users WHERE id = v_actor;
  END IF;
  v_details := jsonb_build_object(
    'delta', v_delta,
    'reference', 'add-on invoice ' || v_invoice_id::text,
    'invoice_id', v_invoice_id,
    'recorded_by_email', v_actor_email);

  UPDATE public.booking_money_reviews
  SET status = 'resolved', decision = 'charged_separately', decision_details = v_details,
      resolved_at = now(), resolved_by = v_actor
  WHERE id = p_review_id;

  INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
  VALUES (v_b.id, 'services_price_resolved', 'admin',
          v_details || jsonb_build_object('review_id', p_review_id, 'decision', 'charged_separately', 'recorded_by', v_actor));

  RETURN jsonb_build_object('review_id', p_review_id, 'invoice_id', v_invoice_id, 'amount', v_delta);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_create_services_invoice(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_services_invoice(uuid) TO authenticated, service_role;
