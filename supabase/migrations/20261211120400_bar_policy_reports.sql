-- Bar policy (1dfqjx6yzpd), review fix: "Generated" bar column must count the
-- new bartender hours and Bar Setup, not only the legacy per-guest bar_subtotal.
-- Full copy of get_daily_generated_revenue_unchecked from
-- 20261119140000_reports_second_pass.sql (latest definition; no later
-- redefinition exists). Only bar_generated changes. Same signature and return
-- type, so existing REVOKE/GRANT stay in effect.
CREATE OR REPLACE FUNCTION public.get_daily_generated_revenue_unchecked(p_start_date date, p_end_date date)
RETURNS TABLE(generated_date date, booking_count bigint, total_generated numeric, baseline_generated numeric, cleaning_generated numeric, production_generated numeric, addon_generated numeric, bar_generated numeric, tax_generated numeric, discount_generated numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT (b.created_at AT TIME ZONE 'America/New_York')::date AS generated_date, COUNT(*) AS booking_count,
    SUM(b.total_amount) AS total_generated, SUM(b.base_rental) AS baseline_generated,
    SUM(b.cleaning_fee) AS cleaning_generated, SUM(b.package_cost) AS production_generated,
    SUM(b.optional_services) AS addon_generated,
    SUM(COALESCE(b.bar_subtotal, 0) + COALESCE(b.bartender_cost, 0) + COALESCE(b.bar_setup_cost, 0)) AS bar_generated,
    SUM(b.taxes_fees) AS tax_generated,
    SUM(-1 * COALESCE(b.discount_amount, 0)) AS discount_generated
  FROM public.bookings b
  WHERE (b.created_at AT TIME ZONE 'America/New_York')::date BETWEEN p_start_date AND p_end_date
    AND b.booking_origin = 'website'
    AND b.deposit_paid_at IS NOT NULL
    AND b.status::text NOT IN ('cancelled', 'declined')
    AND COALESCE(b.lifecycle_status, '') <> 'cancelled'
  GROUP BY (b.created_at AT TIME ZONE 'America/New_York')::date
  ORDER BY (b.created_at AT TIME ZONE 'America/New_York')::date;
$function$;

REVOKE ALL ON FUNCTION public.get_daily_generated_revenue_unchecked(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_daily_generated_revenue_unchecked(date, date) TO service_role;
