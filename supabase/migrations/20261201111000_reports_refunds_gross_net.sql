-- =============================================================================
-- Reports: refunds, cancelled reservations, gross/net, external row.
-- Decisions by Luis 2026-11-30 (ClickUp 86e40ach2 follow-up).
--
-- 1. booking_refunds: the one record of money given back on a booking. Admins
--    write through admin_record_refund() (idempotent on stripe_refund_id);
--    nobody reads or writes the table directly except service_role.
-- 2. Cancelled bookings never count in Collected / Net / Gross. Their money is
--    reported apart: collected (what the guest was charged, card fee included),
--    refunded (booking_refunds), held = collected - refunded. The old framing
--    "cancelled, no refund decision" is gone: a refund lowers what is held.
-- 3. Ledger sources after this migration:
--      booking              revenue lines of non-cancelled bookings
--      invoice              paid standalone/recurring invoices (net)
--      card_fee             card fees guests paid on top
--      external             paid on an external platform (Peerspace, Giggster...)
--      cancelled_collected  charged on a cancelled booking (by payment day)
--      cancelled_refund     refund on a cancelled booking (negative, by refund day)
--    Net = booking + invoice. Gross = Net + card_fee. Daily and monthly are
--    both sums of the same dated rows, so daily totals = monthly totals.
-- 4. admin_record_refund_decision (BookingDetail refund card) also writes its
--    refund into booking_refunds, so there is one source of refunded money.
--
-- Old result columns are kept for the front that is live while this migration
-- lands: cancelled_kept_* are now always 0 (nothing cancelled is added to Net),
-- cancelled_unrecorded_* carry the held amount. New columns are appended.
-- populate_booking_revenue_items is NOT changed. Idempotent.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Table
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.booking_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  refunded_at timestamptz NOT NULL,
  stripe_refund_id text UNIQUE,
  method text NOT NULL DEFAULT 'stripe'
    CHECK (method IN ('stripe', 'cash', 'zelle', 'check', 'other')),
  note text,
  recorded_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_refunds_stripe_id_not_blank CHECK (stripe_refund_id IS NULL OR btrim(stripe_refund_id) <> '')
);

CREATE INDEX IF NOT EXISTS booking_refunds_booking_idx ON public.booking_refunds (booking_id, refunded_at);
CREATE INDEX IF NOT EXISTS booking_refunds_refunded_at_idx ON public.booking_refunds (refunded_at);

ALTER TABLE public.booking_refunds ENABLE ROW LEVEL SECURITY;
-- No policies on purpose: anon and authenticated have no table access at all.
-- Admins read through admin_cancelled_reservations() and write through
-- admin_record_refund(), both SECURITY DEFINER with _assert_admin_or_service().
REVOKE ALL ON public.booking_refunds FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.booking_refunds TO service_role;

-- -----------------------------------------------------------------------------
-- 2. What OEV collected on cancelled bookings, one row per payment. Same rules
--    as the 20261119140000 ledger: deposit/balance only when OEV took the
--    payment (not external, policy takes payment), add-on invoices always.
--    Amount = total charged (the card fee is part of what the guest paid).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._cancelled_collections_unchecked()
RETURNS TABLE(booking_id uuid, d date, split text, amt numeric, descr text, ts timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH bk AS (
    SELECT b.id, b.booking_origin::text AS booking_origin, b.deposit_paid_at, b.balance_paid_at,
           b.deposit_amount, b.balance_amount, b.deposit_total_charged, b.balance_total_charged,
           COALESCE(p.requires_payment, true) AS takes_payment
    FROM public.bookings b
    LEFT JOIN public.booking_policies p ON p.id = b.policy_id
    WHERE b.status::text IN ('cancelled', 'declined') OR COALESCE(b.lifecycle_status, '') = 'cancelled'
  )
  SELECT bk.id, (bk.deposit_paid_at AT TIME ZONE 'America/New_York')::date,
         'deposit'::text, round(COALESCE(bk.deposit_total_charged, bk.deposit_amount, 0), 2),
         'Deposit collected (cancelled booking)'::text, bk.deposit_paid_at
  FROM bk
  WHERE bk.booking_origin <> 'external' AND bk.takes_payment AND bk.deposit_paid_at IS NOT NULL
  UNION ALL
  SELECT bk.id, (bk.balance_paid_at AT TIME ZONE 'America/New_York')::date,
         'balance', round(COALESCE(bk.balance_total_charged, bk.balance_amount, 0), 2),
         'Balance collected (cancelled booking)', bk.balance_paid_at
  FROM bk
  WHERE bk.booking_origin <> 'external' AND bk.takes_payment AND bk.balance_paid_at IS NOT NULL
  UNION ALL
  SELECT bk.id, (i.paid_at AT TIME ZONE 'America/New_York')::date,
         'addon', round(COALESCE(i.total_charged, i.total_amount, 0), 2),
         'Add-on invoice collected (cancelled booking)', i.paid_at
  FROM bk
  JOIN public.booking_addon_invoices i ON i.booking_id = bk.id
  WHERE i.paid_at IS NOT NULL;
$function$;

CREATE OR REPLACE FUNCTION public._cancelled_booking_collected(p_booking_id uuid)
RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE(round(sum(c.amt), 2), 0)
  FROM public._cancelled_collections_unchecked() c
  WHERE c.booking_id = p_booking_id;
$function$;

-- -----------------------------------------------------------------------------
-- 3. Ledger (same return type, new body)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._revenue_ledger_unchecked(p_start_date date, p_end_date date)
RETURNS TABLE(
  entry_date date, source text, booking_id uuid, invoice_id uuid,
  reservation_number text, invoice_number text, event_date date, event_type text,
  booking_type text, booking_origin text, guest_name text,
  item_category text, item_type text, payment_split text,
  amount numeric, quantity integer, description text, created_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH bk AS (
    SELECT b.id, b.reservation_number, b.event_date, b.event_type,
           b.booking_type::text AS booking_type, b.booking_origin::text AS booking_origin,
           b.full_name, b.deposit_paid_at, b.balance_paid_at, b.deposit_amount, b.balance_amount,
           b.deposit_fee, b.balance_fee,
           (b.status::text IN ('cancelled', 'declined') OR COALESCE(b.lifecycle_status, '') = 'cancelled') AS is_cancelled
    FROM public.bookings b
  ),
  ledger AS (
    SELECT bri.payment_date AS entry_date, 'booking'::text AS source, bri.booking_id, NULL::uuid AS invoice_id,
           bri.item_category, bri.item_type, bri.payment_split, bri.amount, bri.quantity,
           bri.description, bri.created_at
    FROM public.booking_revenue_items bri
    JOIN bk ON bk.id = bri.booking_id
    WHERE bri.payment_date IS NOT NULL
      AND NOT bk.is_cancelled
      AND (bk.booking_origin = 'website' OR bri.payment_split = 'addon')
    UNION ALL
    SELECT (bk.deposit_paid_at AT TIME ZONE 'America/New_York')::date, 'card_fee', bk.id, NULL::uuid,
           'card_fee', 'deposit', 'deposit', round(bk.deposit_fee, 2), NULL::integer,
           'Card fee on deposit', bk.deposit_paid_at
    FROM bk
    WHERE NOT bk.is_cancelled AND bk.booking_origin <> 'external'
      AND bk.deposit_paid_at IS NOT NULL AND COALESCE(bk.deposit_fee, 0) <> 0
    UNION ALL
    SELECT (bk.balance_paid_at AT TIME ZONE 'America/New_York')::date, 'card_fee', bk.id, NULL::uuid,
           'card_fee', 'balance', 'balance', round(bk.balance_fee, 2), NULL::integer,
           'Card fee on balance', bk.balance_paid_at
    FROM bk
    WHERE NOT bk.is_cancelled AND bk.booking_origin <> 'external'
      AND bk.balance_paid_at IS NOT NULL AND COALESCE(bk.balance_fee, 0) <> 0
    UNION ALL
    SELECT (i.paid_at AT TIME ZONE 'America/New_York')::date, 'card_fee', bk.id, NULL::uuid,
           'card_fee', 'addon', 'addon', round(i.processing_fee, 2), NULL::integer,
           'Card fee on add-on invoice', i.paid_at
    FROM bk
    JOIN public.booking_addon_invoices i ON i.booking_id = bk.id
    WHERE NOT bk.is_cancelled AND i.paid_at IS NOT NULL AND COALESCE(i.processing_fee, 0) <> 0
    UNION ALL
    SELECT (inv.paid_at AT TIME ZONE 'America/New_York')::date, 'invoice', NULL::uuid, inv.id,
           'invoice',
           CASE WHEN COALESCE(inv.is_recurring, false) OR inv.recurring_parent_id IS NOT NULL
                THEN 'recurring' ELSE 'standalone' END,
           'invoice', round(inv.amount, 2), NULL::integer, inv.title, inv.paid_at
    FROM public.invoices inv
    WHERE inv.payment_status = 'paid' AND inv.paid_at IS NOT NULL AND inv.voided_at IS NULL
    UNION ALL
    SELECT (inv.paid_at AT TIME ZONE 'America/New_York')::date, 'card_fee', NULL::uuid, inv.id,
           'card_fee', 'invoice', 'invoice', round(inv.processing_fee, 2), NULL::integer,
           'Card fee on invoice', inv.paid_at
    FROM public.invoices inv
    WHERE inv.payment_status = 'paid' AND inv.paid_at IS NOT NULL AND inv.voided_at IS NULL
      AND inv.paid_offline_method IS NULL AND COALESCE(inv.processing_fee, 0) <> 0
    UNION ALL
    -- Cancelled bookings: what was charged, by payment day. Never in Net.
    SELECT cm.d, 'cancelled_collected', cm.booking_id, NULL::uuid,
           'cancelled_collected', cm.split, cm.split, cm.amt, NULL::integer, cm.descr, cm.ts
    FROM public._cancelled_collections_unchecked() cm
    WHERE cm.amt <> 0
    UNION ALL
    -- Refunds on cancelled bookings, negative, by refund day. Never in Net.
    SELECT (r.refunded_at AT TIME ZONE 'America/New_York')::date, 'cancelled_refund', r.booking_id, NULL::uuid,
           'cancelled_refund', r.method, 'refund', -r.amount, NULL::integer,
           'Refund' || COALESCE(' ' || r.stripe_refund_id, ' (' || r.method || ')'), r.refunded_at
    FROM public.booking_refunds r
    JOIN bk ON bk.id = r.booking_id
    WHERE bk.is_cancelled
    UNION ALL
    SELECT (bk.deposit_paid_at AT TIME ZONE 'America/New_York')::date, 'external', bk.id, NULL::uuid,
           'external', 'deposit', 'deposit', round(bk.deposit_amount, 2), NULL::integer,
           'Paid on external platform', bk.deposit_paid_at
    FROM bk
    WHERE NOT bk.is_cancelled AND bk.booking_origin = 'external'
      AND bk.deposit_paid_at IS NOT NULL AND COALESCE(bk.deposit_amount, 0) <> 0
    UNION ALL
    SELECT (bk.balance_paid_at AT TIME ZONE 'America/New_York')::date, 'external', bk.id, NULL::uuid,
           'external', 'balance', 'balance', round(bk.balance_amount, 2), NULL::integer,
           'Paid on external platform', bk.balance_paid_at
    FROM bk
    WHERE NOT bk.is_cancelled AND bk.booking_origin = 'external'
      AND bk.balance_paid_at IS NOT NULL AND COALESCE(bk.balance_amount, 0) <> 0
  )
  SELECT l.entry_date, l.source, l.booking_id, l.invoice_id,
         bk.reservation_number, inv.invoice_number, bk.event_date, bk.event_type,
         bk.booking_type, COALESCE(bk.booking_origin, CASE WHEN l.invoice_id IS NOT NULL THEN 'invoice' END),
         COALESCE(bk.full_name, inv.customer_name, inv.customer_email),
         l.item_category, l.item_type, l.payment_split, l.amount, l.quantity, l.description, l.created_at
  FROM ledger l
  LEFT JOIN bk ON bk.id = l.booking_id
  LEFT JOIN public.invoices inv ON inv.id = l.invoice_id
  WHERE l.entry_date BETWEEN p_start_date AND p_end_date;
$function$;

-- -----------------------------------------------------------------------------
-- 4. Rollup + summary/daily/monthly (return types grow: drop and recreate)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_revenue_summary(date, date);
DROP FUNCTION IF EXISTS public.get_revenue_summary_unchecked(date, date);
DROP FUNCTION IF EXISTS public.get_daily_revenue(date, date);
DROP FUNCTION IF EXISTS public.get_daily_revenue_unchecked(date, date);
DROP FUNCTION IF EXISTS public.get_monthly_revenue(date, date);
DROP FUNCTION IF EXISTS public.get_monthly_revenue_unchecked(date, date);
DROP FUNCTION IF EXISTS public._revenue_rollup_unchecked(date, date, text);

CREATE FUNCTION public._revenue_rollup_unchecked(p_start_date date, p_end_date date, p_grain text)
RETURNS TABLE(
  period_start date, booking_count bigint, payment_days bigint,
  baseline_revenue numeric, cleaning_revenue numeric, production_revenue numeric,
  addon_revenue numeric, bar_revenue numeric, other_revenue numeric, tax_amount numeric,
  discount_amount numeric, booking_revenue numeric,
  invoice_revenue numeric, invoice_count bigint,
  cancelled_kept_revenue numeric, cancelled_kept_count bigint,
  collected_net numeric, card_fees numeric, collected_gross numeric,
  cancelled_unrecorded_amount numeric, cancelled_unrecorded_count bigint,
  external_amount numeric, external_count bigint,
  cancelled_collected numeric, cancelled_refunded numeric, cancelled_held numeric, cancelled_count bigint
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT
    CASE p_grain
      WHEN 'day' THEN l.entry_date
      WHEN 'month' THEN date_trunc('month', l.entry_date)::date
      ELSE p_start_date
    END,
    COUNT(DISTINCT l.booking_id) FILTER (WHERE l.source IN ('booking', 'card_fee')),
    COUNT(DISTINCT l.entry_date) FILTER (WHERE l.source IN ('booking', 'invoice', 'card_fee')),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source = 'booking' AND l.item_category = 'baseline'), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source = 'booking' AND l.item_category IN ('cleaning_base', 'cleaning_surcharge')), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source = 'booking' AND l.item_category = 'production'), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source = 'booking' AND l.item_category = 'addon'), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source = 'booking' AND l.item_category = 'bar_service'), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source = 'booking' AND l.item_category NOT IN
      ('baseline', 'cleaning_base', 'cleaning_surcharge', 'production', 'addon', 'bar_service', 'discount')), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source = 'booking' AND l.item_category = 'tax'), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source = 'booking' AND l.item_category = 'discount'), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source = 'booking'), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source = 'invoice'), 0),
    COUNT(DISTINCT l.invoice_id) FILTER (WHERE l.source = 'invoice'),
    0::numeric,
    0::bigint,
    COALESCE(SUM(l.amount) FILTER (WHERE l.source IN ('booking', 'invoice')), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source = 'card_fee'), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source IN ('booking', 'invoice', 'card_fee')), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source IN ('cancelled_collected', 'cancelled_refund')), 0),
    COUNT(DISTINCT l.booking_id) FILTER (WHERE l.source IN ('cancelled_collected', 'cancelled_refund')),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source = 'external'), 0),
    COUNT(DISTINCT l.booking_id) FILTER (WHERE l.source = 'external'),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source = 'cancelled_collected'), 0),
    COALESCE(-SUM(l.amount) FILTER (WHERE l.source = 'cancelled_refund'), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.source IN ('cancelled_collected', 'cancelled_refund')), 0),
    COUNT(DISTINCT l.booking_id) FILTER (WHERE l.source IN ('cancelled_collected', 'cancelled_refund'))
  FROM public._revenue_ledger_unchecked(p_start_date, p_end_date) l
  GROUP BY 1
  ORDER BY 1;
$function$;

CREATE FUNCTION public.get_revenue_summary_unchecked(p_start_date date, p_end_date date)
RETURNS TABLE(
  booking_count bigint, payment_days bigint, booking_revenue numeric, discount_amount numeric,
  invoice_revenue numeric, invoice_count bigint,
  cancelled_kept_revenue numeric, cancelled_kept_count bigint,
  collected_net numeric, card_fees numeric, collected_gross numeric,
  cancelled_unrecorded_amount numeric, cancelled_unrecorded_count bigint,
  external_amount numeric, external_count bigint,
  cancelled_collected numeric, cancelled_refunded numeric, cancelled_held numeric, cancelled_count bigint
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE(r.booking_count, 0), COALESCE(r.payment_days, 0),
         COALESCE(r.booking_revenue, 0), COALESCE(r.discount_amount, 0),
         COALESCE(r.invoice_revenue, 0), COALESCE(r.invoice_count, 0),
         COALESCE(r.cancelled_kept_revenue, 0), COALESCE(r.cancelled_kept_count, 0),
         COALESCE(r.collected_net, 0), COALESCE(r.card_fees, 0), COALESCE(r.collected_gross, 0),
         COALESCE(r.cancelled_unrecorded_amount, 0), COALESCE(r.cancelled_unrecorded_count, 0),
         COALESCE(r.external_amount, 0), COALESCE(r.external_count, 0),
         COALESCE(r.cancelled_collected, 0), COALESCE(r.cancelled_refunded, 0),
         COALESCE(r.cancelled_held, 0), COALESCE(r.cancelled_count, 0)
  FROM (SELECT 1) one
  LEFT JOIN public._revenue_rollup_unchecked(p_start_date, p_end_date, 'all') r ON true;
$function$;

CREATE FUNCTION public.get_revenue_summary(p_start_date date, p_end_date date)
RETURNS TABLE(
  booking_count bigint, payment_days bigint, booking_revenue numeric, discount_amount numeric,
  invoice_revenue numeric, invoice_count bigint,
  cancelled_kept_revenue numeric, cancelled_kept_count bigint,
  collected_net numeric, card_fees numeric, collected_gross numeric,
  cancelled_unrecorded_amount numeric, cancelled_unrecorded_count bigint,
  external_amount numeric, external_count bigint,
  cancelled_collected numeric, cancelled_refunded numeric, cancelled_held numeric, cancelled_count bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._assert_admin_or_service();
  RETURN QUERY SELECT * FROM public.get_revenue_summary_unchecked(p_start_date, p_end_date);
END;
$function$;

CREATE FUNCTION public.get_daily_revenue_unchecked(p_start_date date, p_end_date date)
RETURNS TABLE(
  revenue_date date, total_revenue numeric, booking_count bigint,
  baseline_revenue numeric, cleaning_revenue numeric, production_revenue numeric,
  addon_revenue numeric, bar_revenue numeric, fee_revenue numeric, discount_amount numeric,
  tax_amount numeric, other_revenue numeric, invoice_revenue numeric, cancelled_kept_revenue numeric,
  collected_net numeric, card_fees numeric, collected_gross numeric,
  cancelled_unrecorded_amount numeric, external_amount numeric,
  external_count bigint, cancelled_collected numeric, cancelled_refunded numeric, cancelled_held numeric
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT r.period_start, r.booking_revenue, r.booking_count,
         r.baseline_revenue, r.cleaning_revenue, r.production_revenue,
         r.addon_revenue, r.bar_revenue, r.card_fees, r.discount_amount,
         r.tax_amount, r.other_revenue, r.invoice_revenue, r.cancelled_kept_revenue,
         r.collected_net, r.card_fees, r.collected_gross,
         r.cancelled_unrecorded_amount, r.external_amount,
         r.external_count, r.cancelled_collected, r.cancelled_refunded, r.cancelled_held
  FROM public._revenue_rollup_unchecked(p_start_date, p_end_date, 'day') r
  ORDER BY r.period_start;
$function$;

CREATE FUNCTION public.get_daily_revenue(p_start_date date, p_end_date date)
RETURNS TABLE(
  revenue_date date, total_revenue numeric, booking_count bigint,
  baseline_revenue numeric, cleaning_revenue numeric, production_revenue numeric,
  addon_revenue numeric, bar_revenue numeric, fee_revenue numeric, discount_amount numeric,
  tax_amount numeric, other_revenue numeric, invoice_revenue numeric, cancelled_kept_revenue numeric,
  collected_net numeric, card_fees numeric, collected_gross numeric,
  cancelled_unrecorded_amount numeric, external_amount numeric,
  external_count bigint, cancelled_collected numeric, cancelled_refunded numeric, cancelled_held numeric
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._assert_admin_or_service();
  RETURN QUERY SELECT * FROM public.get_daily_revenue_unchecked(p_start_date, p_end_date);
END;
$function$;

CREATE FUNCTION public.get_monthly_revenue_unchecked(p_start_date date, p_end_date date)
RETURNS TABLE(
  revenue_month text, year_month date, total_revenue numeric, booking_count bigint,
  baseline_revenue numeric, cleaning_revenue numeric, production_revenue numeric,
  addon_revenue numeric, bar_revenue numeric, other_revenue numeric, discount_amount numeric,
  invoice_revenue numeric, cancelled_kept_revenue numeric,
  collected_net numeric, card_fees numeric, collected_gross numeric,
  cancelled_unrecorded_amount numeric, cancelled_unrecorded_count bigint,
  external_amount numeric, external_count bigint,
  cancelled_collected numeric, cancelled_refunded numeric, cancelled_held numeric, cancelled_count bigint
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT to_char(r.period_start, 'YYYY-MM'), r.period_start, r.booking_revenue, r.booking_count,
         r.baseline_revenue, r.cleaning_revenue, r.production_revenue,
         r.addon_revenue, r.bar_revenue, r.other_revenue, r.discount_amount,
         r.invoice_revenue, r.cancelled_kept_revenue,
         r.collected_net, r.card_fees, r.collected_gross,
         r.cancelled_unrecorded_amount, r.cancelled_unrecorded_count,
         r.external_amount, r.external_count,
         r.cancelled_collected, r.cancelled_refunded, r.cancelled_held, r.cancelled_count
  FROM public._revenue_rollup_unchecked(p_start_date, p_end_date, 'month') r
  ORDER BY r.period_start;
$function$;

CREATE FUNCTION public.get_monthly_revenue(p_start_date date, p_end_date date)
RETURNS TABLE(
  revenue_month text, year_month date, total_revenue numeric, booking_count bigint,
  baseline_revenue numeric, cleaning_revenue numeric, production_revenue numeric,
  addon_revenue numeric, bar_revenue numeric, other_revenue numeric, discount_amount numeric,
  invoice_revenue numeric, cancelled_kept_revenue numeric,
  collected_net numeric, card_fees numeric, collected_gross numeric,
  cancelled_unrecorded_amount numeric, cancelled_unrecorded_count bigint,
  external_amount numeric, external_count bigint,
  cancelled_collected numeric, cancelled_refunded numeric, cancelled_held numeric, cancelled_count bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._assert_admin_or_service();
  RETURN QUERY SELECT * FROM public.get_monthly_revenue_unchecked(p_start_date, p_end_date);
END;
$function$;

-- Category and segment: same return types, bodies drop the cancelled sources.
CREATE OR REPLACE FUNCTION public.get_revenue_by_category_unchecked(p_start_date date, p_end_date date)
RETURNS TABLE(category text, item_type text, total_amount numeric, item_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN l.source = 'booking' THEN l.item_category ELSE l.source END AS category,
         l.item_type, SUM(l.amount) AS total_amount, COUNT(*) AS item_count
  FROM public._revenue_ledger_unchecked(p_start_date, p_end_date) l
  WHERE l.source IN ('booking', 'invoice', 'card_fee')
  GROUP BY 1, 2
  ORDER BY 1, 3 DESC;
$function$;

CREATE OR REPLACE FUNCTION public.get_revenue_by_segment_unchecked(p_start_date date, p_end_date date, p_segment_by text DEFAULT 'booking_origin'::text)
RETURNS TABLE(segment text, total_revenue numeric, booking_count bigint, avg_revenue numeric, external_amount numeric, external_count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
#variable_conflict use_column
BEGIN
  IF p_segment_by IS NULL OR p_segment_by NOT IN ('booking_origin', 'event_type', 'booking_type') THEN
    RAISE EXCEPTION 'segment must be booking_origin, event_type or booking_type' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT s.seg,
         COALESCE(SUM(s.amount) FILTER (WHERE s.source = 'booking'), 0),
         COUNT(DISTINCT s.booking_id) FILTER (WHERE s.source = 'booking'),
         ROUND(COALESCE(SUM(s.amount) FILTER (WHERE s.source = 'booking'), 0)
               / NULLIF(COUNT(DISTINCT s.booking_id) FILTER (WHERE s.source = 'booking'), 0), 2),
         COALESCE(SUM(s.amount) FILTER (WHERE s.source = 'external'), 0),
         COUNT(DISTINCT s.booking_id) FILTER (WHERE s.source = 'external')
  FROM (
    SELECT CASE p_segment_by
             WHEN 'booking_origin' THEN l.booking_origin
             WHEN 'event_type' THEN l.event_type
             ELSE l.booking_type
           END AS seg,
           l.source, l.booking_id, l.amount
    FROM public._revenue_ledger_unchecked(p_start_date, p_end_date) l
    WHERE l.booking_id IS NOT NULL AND l.source IN ('booking', 'external')
  ) s
  GROUP BY s.seg
  ORDER BY 2 DESC, 5 DESC;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 5. CSV export: net_amount / gross_amount per line, so that in the file
--    SUM(net_amount) = Net and SUM(gross_amount) = Gross of the same range.
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_revenue_line_items_export(date, date);
DROP FUNCTION IF EXISTS public.get_revenue_line_items_export_unchecked(date, date);

CREATE FUNCTION public.get_revenue_line_items_export_unchecked(p_start_date date, p_end_date date)
RETURNS TABLE(
  source text, counted_as text, reservation_number text, invoice_number text,
  event_date date, payment_date date, payment_split text, event_type text, booking_type text,
  booking_origin text, guest_name text, item_category text, item_type text,
  amount numeric, quantity integer, description text, created_at timestamptz,
  net_amount numeric, gross_amount numeric
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT l.source,
         CASE l.source
           WHEN 'card_fee' THEN 'card_fee'
           WHEN 'external' THEN 'external_platform'
           WHEN 'cancelled_collected' THEN 'cancelled_collected'
           WHEN 'cancelled_refund' THEN 'cancelled_refund'
           ELSE 'collected_net'
         END,
         l.reservation_number, l.invoice_number, l.event_date, l.entry_date, l.payment_split,
         l.event_type, l.booking_type, l.booking_origin, l.guest_name,
         l.item_category, l.item_type, l.amount, l.quantity, l.description, l.created_at,
         CASE WHEN l.source IN ('booking', 'invoice') THEN l.amount ELSE 0 END,
         CASE WHEN l.source IN ('booking', 'invoice', 'card_fee') THEN l.amount ELSE 0 END
  FROM public._revenue_ledger_unchecked(p_start_date, p_end_date) l
  ORDER BY l.entry_date, l.source, l.reservation_number, l.invoice_number, l.item_category;
$function$;

CREATE FUNCTION public.get_revenue_line_items_export(p_start_date date, p_end_date date)
RETURNS TABLE(
  source text, counted_as text, reservation_number text, invoice_number text,
  event_date date, payment_date date, payment_split text, event_type text, booking_type text,
  booking_origin text, guest_name text, item_category text, item_type text,
  amount numeric, quantity integer, description text, created_at timestamptz,
  net_amount numeric, gross_amount numeric
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._assert_admin_or_service();
  RETURN QUERY SELECT * FROM public.get_revenue_line_items_export_unchecked(p_start_date, p_end_date);
END;
$function$;

-- -----------------------------------------------------------------------------
-- 6. Cancelled reservations list. A cancelled booking that collected money is
--    listed when one of its payments or refunds falls in the range; its
--    amounts are lifetime (all payments, all refunds) so held is the real
--    money still with OEV.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_cancelled_reservations(p_start_date date, p_end_date date)
RETURNS TABLE(
  booking_id uuid, reservation_number text, guest_name text, event_date date,
  booking_origin text, cancelled_at timestamptz,
  collected numeric, refunded numeric, net_kept numeric,
  refund_count bigint, last_refunded_at timestamptz, refunds jsonb
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
#variable_conflict use_column
BEGIN
  PERFORM public._assert_admin_or_service();
  IF p_start_date IS NULL OR p_end_date IS NULL OR p_end_date < p_start_date THEN
    RAISE EXCEPTION 'choose a valid date range' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH col AS (
    SELECT c.booking_id, round(sum(c.amt), 2) AS collected,
           bool_or(c.d BETWEEN p_start_date AND p_end_date) AS paid_in_range
    FROM public._cancelled_collections_unchecked() c
    GROUP BY c.booking_id
  ),
  ref AS (
    SELECT r.booking_id, round(sum(r.amount), 2) AS refunded, count(*) AS n, max(r.refunded_at) AS last_at,
           bool_or((r.refunded_at AT TIME ZONE 'America/New_York')::date BETWEEN p_start_date AND p_end_date) AS refunded_in_range,
           jsonb_agg(jsonb_build_object(
             'id', r.id, 'amount', r.amount, 'refunded_at', r.refunded_at,
             'stripe_refund_id', r.stripe_refund_id, 'method', r.method, 'note', r.note
           ) ORDER BY r.refunded_at, r.created_at) AS refunds
    FROM public.booking_refunds r
    GROUP BY r.booking_id
  )
  SELECT b.id, b.reservation_number, b.full_name, b.event_date, b.booking_origin::text, b.cancelled_at,
         col.collected, COALESCE(ref.refunded, 0), round(col.collected - COALESCE(ref.refunded, 0), 2),
         COALESCE(ref.n, 0), ref.last_at, COALESCE(ref.refunds, '[]'::jsonb)
  FROM col
  JOIN public.bookings b ON b.id = col.booking_id
  LEFT JOIN ref ON ref.booking_id = col.booking_id
  WHERE col.collected > 0
    AND (col.paid_in_range OR COALESCE(ref.refunded_in_range, false))
  ORDER BY b.event_date, b.reservation_number;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 7. Record a refund. Idempotent on stripe_refund_id: the same Stripe refund
--    recorded twice (same booking, same amount) returns the first row.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_record_refund(
  p_booking_id uuid,
  p_amount numeric,
  p_refunded_at timestamptz,
  p_stripe_refund_id text DEFAULT NULL,
  p_method text DEFAULT 'stripe',
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_b public.bookings%ROWTYPE;
  v_sid text := NULLIF(btrim(COALESCE(p_stripe_refund_id, '')), '');
  v_method text := COALESCE(NULLIF(btrim(COALESCE(p_method, '')), ''), 'stripe');
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_amount numeric;
  v_actor uuid := auth.uid();
  v_existing public.booking_refunds%ROWTYPE;
  v_id uuid;
  v_collected numeric;
  v_refunded_before numeric;
  v_refunded numeric;
  v_prev_decided numeric;
BEGIN
  PERFORM public._assert_admin_or_service();

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'refund amount must be more than 0' USING ERRCODE = '22023';
  END IF;
  IF round(p_amount, 2) <> p_amount THEN
    RAISE EXCEPTION 'refund amount must be in dollars and cents' USING ERRCODE = '22023';
  END IF;
  v_amount := round(p_amount, 2);
  IF p_refunded_at IS NULL THEN
    RAISE EXCEPTION 'refund date is required' USING ERRCODE = '22023';
  END IF;
  IF p_refunded_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'refund date cannot be in the future' USING ERRCODE = '22023';
  END IF;
  IF v_method NOT IN ('stripe', 'cash', 'zelle', 'check', 'other') THEN
    RAISE EXCEPTION 'method must be stripe, cash, zelle, check or other' USING ERRCODE = '22023';
  END IF;
  IF v_method = 'stripe' AND v_sid IS NULL THEN
    RAISE EXCEPTION 'a Stripe refund needs its refund id (re_...)' USING ERRCODE = '22023';
  END IF;
  IF v_sid IS NOT NULL AND v_sid !~ '^[a-z]{2,5}_[A-Za-z0-9]+$' THEN
    RAISE EXCEPTION 'that does not look like a Stripe refund id (re_...)' USING ERRCODE = '22023';
  END IF;
  IF v_method <> 'stripe' AND v_sid IS NOT NULL THEN
    RAISE EXCEPTION 'a Stripe refund id only goes with method stripe' USING ERRCODE = '22023';
  END IF;

  -- One writer per booking at a time: the cap below is checked and the row
  -- inserted under this lock (same lock as the cancel and the refund decision).
  SELECT * INTO v_b FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_sid IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.booking_refunds WHERE stripe_refund_id = v_sid;
    IF FOUND THEN
      IF v_existing.booking_id = p_booking_id AND v_existing.amount = v_amount THEN
        v_refunded := (SELECT COALESCE(sum(amount), 0) FROM public.booking_refunds WHERE booking_id = p_booking_id);
        v_collected := public._cancelled_booking_collected(p_booking_id);
        RETURN jsonb_build_object(
          'refund_id', v_existing.id, 'duplicate', true, 'booking_id', p_booking_id,
          'collected', v_collected, 'refunded', v_refunded, 'net_kept', round(v_collected - v_refunded, 2));
      END IF;
      RAISE EXCEPTION 'Stripe refund % is already recorded (on another booking or with another amount)', v_sid
        USING ERRCODE = '23505';
    END IF;
  END IF;

  IF NOT (v_b.status::text IN ('cancelled', 'declined') OR COALESCE(v_b.lifecycle_status, '') = 'cancelled') THEN
    RAISE EXCEPTION 'refunds are recorded here only for cancelled bookings' USING ERRCODE = 'P0001';
  END IF;

  v_collected := public._cancelled_booking_collected(p_booking_id);
  IF v_collected <= 0 THEN
    RAISE EXCEPTION 'nothing was collected on this booking' USING ERRCODE = 'P0001';
  END IF;
  SELECT COALESCE(sum(amount), 0) INTO v_refunded_before FROM public.booking_refunds WHERE booking_id = p_booking_id;
  IF v_refunded_before + v_amount > v_collected THEN
    RAISE EXCEPTION 'refunds would total % but only % was collected (% already refunded)',
      to_char(v_refunded_before + v_amount, 'FM999999990.00'),
      to_char(v_collected, 'FM999999990.00'),
      to_char(v_refunded_before, 'FM999999990.00')
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.booking_refunds (booking_id, amount, refunded_at, stripe_refund_id, method, note, recorded_by)
  VALUES (p_booking_id, v_amount, p_refunded_at, v_sid, v_method, v_note, v_actor)
  ON CONFLICT (stripe_refund_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    -- Same Stripe refund inserted concurrently from another booking's call.
    RAISE EXCEPTION 'Stripe refund % is already recorded', v_sid USING ERRCODE = '23505';
  END IF;
  v_refunded := v_refunded_before + v_amount;

  -- Fully refunded: close the open refund review (BookingDetail) and let the
  -- existing sync set payment_status = refunded. Partial refunds leave the
  -- review open for the office to decide what is kept.
  IF v_refunded >= v_collected THEN
    SELECT COALESCE(sum((decision_details->>'refund_amount')::numeric + (decision_details->>'kept_amount')::numeric), 0)
    INTO v_prev_decided
    FROM public.booking_money_reviews
    WHERE booking_id = p_booking_id AND kind = 'refund' AND status = 'resolved';
    UPDATE public.booking_money_reviews
    SET status = 'resolved', decision = 'refunded_in_full',
        decision_details = jsonb_build_object(
          'refund_amount', round(GREATEST(v_collected - v_prev_decided, 0), 2),
          'kept_amount', 0,
          'method', v_method,
          'reference', v_sid,
          'refunded_at', p_refunded_at,
          'note', COALESCE(v_note, 'Closed by recorded refunds (booking_refunds)'),
          'source', 'booking_refunds'
        ),
        resolved_at = now(), resolved_by = v_actor
    WHERE booking_id = p_booking_id AND kind = 'refund' AND status = 'open';
    IF FOUND THEN
      PERFORM public._sync_cancelled_payment_status(p_booking_id);
    END IF;
  END IF;

  INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
  VALUES (p_booking_id, 'refund_recorded', 'admin', jsonb_build_object(
    'refund_id', v_id, 'amount', v_amount, 'refunded_at', p_refunded_at,
    'stripe_refund_id', v_sid, 'method', v_method, 'note', v_note,
    'collected', v_collected, 'refunded_total', v_refunded,
    'recorded_by', v_actor, 'recorded_at', now()));

  RETURN jsonb_build_object(
    'refund_id', v_id, 'duplicate', false, 'booking_id', p_booking_id,
    'collected', v_collected, 'refunded', v_refunded, 'net_kept', round(v_collected - v_refunded, 2));
END;
$function$;

-- -----------------------------------------------------------------------------
-- 8. The BookingDetail refund decision writes its refund into booking_refunds
--    too (in-place patch with anchor checks; logic otherwise unchanged).
-- -----------------------------------------------------------------------------
DO $patch$
DECLARE
  v_def text := pg_get_functiondef('public.admin_record_refund_decision(uuid, numeric, text, text, timestamptz, text)'::regprocedure);
  v_cap_anchor text := E'  IF p_amount >= v_total - 0.01 THEN\n';
  v_ins_anchor text := E'  PERFORM public._sync_cancelled_payment_status(p_booking_id);\n';
  v_cap text := E'  -- booking_refunds (20261201111000) is the one record of refunded money.\n'
    || E'  IF p_amount > 0 THEN\n'
    || E'    IF p_method = ''stripe'' AND EXISTS (SELECT 1 FROM public.booking_refunds br\n'
    || E'               WHERE br.stripe_refund_id = v_reference AND br.booking_id <> p_booking_id) THEN\n'
    || E'      RAISE EXCEPTION ''Stripe refund % is already recorded on another booking'', v_reference USING ERRCODE = ''23505'';\n'
    || E'    END IF;\n'
    || E'    IF round(p_amount, 2) + COALESCE((SELECT sum(br.amount) FROM public.booking_refunds br\n'
    || E'         WHERE br.booking_id = p_booking_id\n'
    || E'           AND (COALESCE(p_method, '''') <> ''stripe'' OR br.stripe_refund_id IS DISTINCT FROM v_reference)), 0)\n'
    || E'       > public._cancelled_booking_collected(p_booking_id) + 0.01 THEN\n'
    || E'      RAISE EXCEPTION ''refunds already recorded plus this one would exceed what was collected'' USING ERRCODE = ''22023'';\n'
    || E'    END IF;\n'
    || E'  END IF;\n';
  v_ins text := E'  IF p_amount > 0 THEN\n'
    || E'    INSERT INTO public.booking_refunds (booking_id, amount, refunded_at, stripe_refund_id, method, note, recorded_by)\n'
    || E'    VALUES (p_booking_id, round(p_amount, 2), v_when, CASE WHEN p_method = ''stripe'' THEN v_reference END, p_method,\n'
    || E'            concat_ws('' | '', ''Recorded with the refund decision'',\n'
    || E'                      CASE WHEN p_method <> ''stripe'' THEN ''ref '' || v_reference END, v_note), v_actor)\n'
    || E'    ON CONFLICT (stripe_refund_id) DO NOTHING;\n'
    || E'  END IF;\n';
BEGIN
  IF position('booking_refunds' IN v_def) > 0 THEN
    RAISE NOTICE 'admin_record_refund_decision already writes booking_refunds; skipped';
    RETURN;
  END IF;
  IF (length(v_def) - length(replace(v_def, v_cap_anchor, ''))) / length(v_cap_anchor) <> 1 THEN
    RAISE EXCEPTION 'admin_record_refund_decision: cap anchor not found exactly once';
  END IF;
  IF (length(v_def) - length(replace(v_def, v_ins_anchor, ''))) / length(v_ins_anchor) <> 1 THEN
    RAISE EXCEPTION 'admin_record_refund_decision: insert anchor not found exactly once';
  END IF;
  v_def := replace(v_def, v_cap_anchor, v_cap || v_cap_anchor);
  v_def := replace(v_def, v_ins_anchor, v_ins || v_ins_anchor);
  EXECUTE v_def;
END;
$patch$;

-- Decisions recorded before this migration (none in prod on 2026-11-30): copy
-- their refunds so booking_refunds holds every refund.
INSERT INTO public.booking_refunds (booking_id, amount, refunded_at, stripe_refund_id, method, note, recorded_by)
SELECT r.booking_id,
       round((r.decision_details->>'refund_amount')::numeric, 2),
       COALESCE((r.decision_details->>'refunded_at')::timestamptz, r.resolved_at, r.created_at),
       CASE WHEN r.decision_details->>'method' = 'stripe' THEN NULLIF(r.decision_details->>'reference', '') END,
       COALESCE(r.decision_details->>'method', 'other'),
       concat_ws(' | ', 'Copied from refund decision ' || r.id::text, r.decision_details->>'note'),
       r.resolved_by
FROM public.booking_money_reviews r
WHERE r.kind = 'refund' AND r.status = 'resolved'
  AND COALESCE((r.decision_details->>'refund_amount')::numeric, 0) > 0
  AND COALESCE(r.decision_details->>'method', 'other') IN ('stripe', 'cash', 'zelle', 'check', 'other')
  AND NOT EXISTS (
    SELECT 1 FROM public.booking_refunds br
    WHERE br.note LIKE 'Copied from refund decision ' || r.id::text || '%'
  )
ON CONFLICT (stripe_refund_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 9. Grants. Helpers and *_unchecked: service_role only. Admin wrappers:
--    authenticated (admin check inside) + service_role. anon never.
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._cancelled_collections_unchecked() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._cancelled_booking_collected(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._revenue_ledger_unchecked(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._revenue_rollup_unchecked(date, date, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_revenue_summary_unchecked(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_daily_revenue_unchecked(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_monthly_revenue_unchecked(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_revenue_by_category_unchecked(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_revenue_by_segment_unchecked(date, date, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_revenue_line_items_export_unchecked(date, date) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public._cancelled_collections_unchecked() TO service_role;
GRANT EXECUTE ON FUNCTION public._cancelled_booking_collected(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public._revenue_ledger_unchecked(date, date) TO service_role;
GRANT EXECUTE ON FUNCTION public._revenue_rollup_unchecked(date, date, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_revenue_summary_unchecked(date, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_daily_revenue_unchecked(date, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_monthly_revenue_unchecked(date, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_revenue_by_category_unchecked(date, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_revenue_by_segment_unchecked(date, date, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_revenue_line_items_export_unchecked(date, date) TO service_role;

REVOKE ALL ON FUNCTION public.get_revenue_summary(date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_daily_revenue(date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_monthly_revenue(date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_revenue_line_items_export(date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_cancelled_reservations(date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_record_refund(uuid, numeric, timestamptz, text, text, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_revenue_summary(date, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_daily_revenue(date, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_monthly_revenue(date, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_revenue_line_items_export(date, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_cancelled_reservations(date, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_record_refund(uuid, numeric, timestamptz, text, text, text) TO authenticated, service_role;
