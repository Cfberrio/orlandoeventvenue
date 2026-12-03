-- Permanent invoice pay page (ClickUp 1dfqjx6wgtn, approved by Luis 2026-12-03).
--
-- orlandoeventvenue.org/pay/INV-xxxx never expires: each visit reuses the
-- invoice's open Stripe Checkout session or, if it is gone, opens a new one.
-- pay-invoice (public edge function, service role inside) stores the new
-- session through this function, which re-checks the invoice under a row lock:
--   * unpaid, not void, status pending/expired, not a recurring template;
--   * still on the session the caller started from (two visitors at once:
--     one wins, the other's session is expired by the caller);
--   * no Void / Mark paid / Resend in progress in OEV Admin (manage-invoice
--     claim younger than 2 minutes).
-- Unlike persist_invoice_session it does not require a recurring parent to be
-- active: a child that was already issued is still owed after the schedule
-- stops. Voiding the child itself still shuts the page off.
-- When it returns false the caller expires the new session and sends nobody to it.

CREATE OR REPLACE FUNCTION public.swap_invoice_checkout_session(
  p_invoice_id uuid,
  p_expected_session text,
  p_session_id text,
  p_pay_url text,
  p_fee_pct numeric,
  p_fee numeric,
  p_total numeric
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_inv public.invoices%ROWTYPE;
BEGIN
  PERFORM public._assert_admin_or_service();
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF v_inv.paid_at IS NOT NULL
     OR v_inv.payment_status NOT IN ('pending', 'expired')
     OR COALESCE(v_inv.recurring_template_only, false)
     OR v_inv.stripe_session_id IS DISTINCT FROM p_expected_session
     OR (v_inv.admin_action_claimed_at IS NOT NULL AND v_inv.admin_action_claimed_at > now() - interval '2 minutes') THEN
    RETURN false;
  END IF;
  UPDATE public.invoices SET
    stripe_session_id = p_session_id,
    payment_url = p_pay_url,
    payment_status = 'pending',
    processing_fee_pct = p_fee_pct,
    processing_fee = p_fee,
    total_charged = p_total,
    updated_at = now()
  WHERE id = p_invoice_id;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.swap_invoice_checkout_session(uuid, text, text, text, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.swap_invoice_checkout_session(uuid, text, text, text, numeric, numeric, numeric) TO service_role;
