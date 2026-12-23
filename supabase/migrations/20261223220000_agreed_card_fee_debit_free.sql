-- Card fee agreed in a lease (ClickUp 1dfqjx71jf7, D&R lease 6.9):
-- X% on credit cards, nothing on debit, 1% on bank transfers.
--
-- agreed_card_fee_pct: NULL = the normal rate on any card (everyone today).
--   Set = that % on credit cards and NO fee on debit; the /pay page then offers
--   credit and debit separately, because Stripe fixes the fee line before the
--   card is known.
-- It lives on the tenant and is copied onto each invoice when it is created, so
-- rent, extra charges and hand-made invoices all follow the lease, and changing
-- the tenant later never changes an invoice already sent.
-- Additive. Apply BEFORE redeploying pay-invoice / create-invoice (they read it).

ALTER TABLE public.lease_tenants ADD COLUMN IF NOT EXISTS agreed_card_fee_pct numeric
  CHECK (agreed_card_fee_pct IS NULL OR agreed_card_fee_pct BETWEEN 0 AND 10);
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS agreed_card_fee_pct numeric
  CHECK (agreed_card_fee_pct IS NULL OR agreed_card_fee_pct BETWEEN 0 AND 10);

CREATE OR REPLACE FUNCTION public.invoices_agreed_card_fee()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.lease_tenant_id IS NOT NULL AND NEW.agreed_card_fee_pct IS NULL THEN
    SELECT t.agreed_card_fee_pct INTO NEW.agreed_card_fee_pct
      FROM public.lease_tenants t WHERE t.id = NEW.lease_tenant_id;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.invoices_agreed_card_fee() FROM PUBLIC, anon, authenticated;

-- zz: triggers run by name, and invoices_rent_from_lease can set lease_tenant_id.
DROP TRIGGER IF EXISTS invoices_zz_agreed_card_fee ON public.invoices;
CREATE TRIGGER invoices_zz_agreed_card_fee BEFORE INSERT ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.invoices_agreed_card_fee();

-- D&R Production: 3% credit, 0% debit. Its rent template shows the credit total.
UPDATE public.lease_tenants SET agreed_card_fee_pct = 3
 WHERE id = 'dc1ab772-4152-4b18-ac23-c8f8a5a470c7';
UPDATE public.invoices SET agreed_card_fee_pct = 3, processing_fee_pct = 3,
       processing_fee = round(amount * 0.03, 2), total_charged = amount + round(amount * 0.03, 2)
 WHERE invoice_number = 'INV-93BC79' AND recurring_template_only AND paid_at IS NULL AND stripe_session_id IS NULL;
