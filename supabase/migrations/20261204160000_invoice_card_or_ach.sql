-- Card or ACH for standalone invoices (ClickUp 1dfqjx6y59h, Luis 2026-12-04).
--
-- payment_method_mode: what the /pay page offers.
--   card   = card only (all existing invoices; still the default)
--   ach    = US bank account (ACH) only
--   choice = payer picks card or ACH on orlandoeventvenue.org/pay/INV-xxxx
-- card_fee_pct: the card % the customer was told when the invoice was sent.
--   processing_fee_pct / processing_fee / total_charged keep describing the
--   CURRENT checkout (card or ACH), so a payer switching to ACH must not
--   overwrite the card % promised in the email.
-- paid_via: the method Stripe actually charged (card / us_bank_account).
-- payment_status gains 'processing' (ACH debit started, not confirmed). There
--   is no CHECK on invoices.payment_status in production (verified 12/4), so
--   no constraint change is needed.
-- Additive and idempotent; the old functions keep working until redeployed.

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS payment_method_mode text NOT NULL DEFAULT 'card',
  ADD COLUMN IF NOT EXISTS card_fee_pct numeric,
  ADD COLUMN IF NOT EXISTS paid_via text,
  ADD COLUMN IF NOT EXISTS ach_processing_at timestamptz,
  ADD COLUMN IF NOT EXISTS ach_failed_at timestamptz,
  ADD COLUMN IF NOT EXISTS ach_failure_reason text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.invoices'::regclass AND conname = 'invoices_payment_method_mode_check'
  ) THEN
    ALTER TABLE public.invoices ADD CONSTRAINT invoices_payment_method_mode_check
      CHECK (payment_method_mode IN ('card', 'ach', 'choice'));
  END IF;
END $$;

-- Every session before this change was card, so the stored % is the card %.
UPDATE public.invoices
SET card_fee_pct = processing_fee_pct
WHERE card_fee_pct IS NULL
  AND processing_fee_pct IS NOT NULL
  AND stripe_session_id IS NOT NULL;

-- Card payments already posted.
UPDATE public.invoices
SET paid_via = 'card'
WHERE paid_via IS NULL AND paid_at IS NOT NULL AND stripe_payment_intent_id IS NOT NULL;

-- Session stores also remember the card % (first value wins). New trailing
-- parameter with a default: functions not yet redeployed call with 7 args.
DROP FUNCTION IF EXISTS public.swap_invoice_checkout_session(uuid, text, text, text, numeric, numeric, numeric);
CREATE OR REPLACE FUNCTION public.swap_invoice_checkout_session(
  p_invoice_id uuid, p_expected_session text, p_session_id text, p_pay_url text,
  p_fee_pct numeric, p_fee numeric, p_total numeric, p_card_fee_pct numeric DEFAULT NULL)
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
    card_fee_pct = COALESCE(card_fee_pct, p_card_fee_pct),
    updated_at = now()
  WHERE id = p_invoice_id;
  RETURN true;
END;
$function$;

DROP FUNCTION IF EXISTS public.persist_invoice_session(uuid, text, text, text, numeric, numeric, numeric);
CREATE OR REPLACE FUNCTION public.persist_invoice_session(
  p_invoice_id uuid, p_expected_session text, p_session_id text, p_url text,
  p_fee_pct numeric, p_fee numeric, p_total numeric, p_card_fee_pct numeric DEFAULT NULL)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_inv public.invoices%ROWTYPE;
  v_parent public.invoices%ROWTYPE;
BEGIN
  PERFORM public._assert_admin_or_service();
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF v_inv.recurring_parent_id IS NOT NULL THEN
    SELECT * INTO v_parent FROM public.invoices WHERE id = v_inv.recurring_parent_id FOR UPDATE;
    IF NOT FOUND OR NOT COALESCE(v_parent.recurring_active, false) OR v_parent.payment_status = 'void' THEN
      RETURN false;
    END IF;
  END IF;
  IF v_inv.paid_at IS NOT NULL OR v_inv.payment_status NOT IN ('pending', 'expired')
     OR v_inv.stripe_session_id IS DISTINCT FROM p_expected_session THEN
    RETURN false;
  END IF;
  UPDATE public.invoices SET
    payment_url = p_url,
    stripe_session_id = p_session_id,
    payment_status = 'pending',
    processing_fee_pct = p_fee_pct,
    processing_fee = p_fee,
    total_charged = p_total,
    -- A send (or resend) states the card % in the email: it becomes the promise.
    card_fee_pct = COALESCE(p_card_fee_pct, card_fee_pct),
    updated_at = now()
  WHERE id = p_invoice_id;
  RETURN true;
END;
$function$;

-- Same grants as before: service role (edge functions) only.
REVOKE ALL ON FUNCTION public.swap_invoice_checkout_session(uuid, text, text, text, numeric, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.persist_invoice_session(uuid, text, text, text, numeric, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.swap_invoice_checkout_session(uuid, text, text, text, numeric, numeric, numeric, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.persist_invoice_session(uuid, text, text, text, numeric, numeric, numeric, numeric) TO service_role;
