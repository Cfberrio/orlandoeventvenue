-- Leases (ClickUp 1dfqjx6yp68), pre-deploy review 2026-12-09.
--
-- A lease extra charge is linked to its invoice (status 'invoiced') before the
-- email goes out. If that invoice is voided or deleted, the charge must go
-- back to 'unbilled' so it can be billed again; before this, it stayed
-- 'invoiced' with no way to re-bill it from the page, and deleting the invoice
-- failed on lease_charges_invoiced_check (ON DELETE SET NULL vs the CHECK).

CREATE OR REPLACE FUNCTION public.release_lease_charges_for_invoice()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.lease_charges
       SET status = 'unbilled', invoice_id = NULL
     WHERE invoice_id = OLD.id AND status = 'invoiced';
    RETURN OLD;
  END IF;

  -- UPDATE: the invoice just became void.
  IF (NEW.payment_status = 'void' AND OLD.payment_status IS DISTINCT FROM 'void')
     OR (NEW.voided_at IS NOT NULL AND OLD.voided_at IS NULL) THEN
    UPDATE public.lease_charges
       SET status = 'unbilled', invoice_id = NULL
     WHERE invoice_id = NEW.id AND status = 'invoiced';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.release_lease_charges_for_invoice() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS invoices_release_lease_charges_on_void ON public.invoices;
CREATE TRIGGER invoices_release_lease_charges_on_void
  AFTER UPDATE OF payment_status, voided_at ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.release_lease_charges_for_invoice();

-- BEFORE DELETE so the charges are released before the FK action runs.
DROP TRIGGER IF EXISTS invoices_release_lease_charges_on_delete ON public.invoices;
CREATE TRIGGER invoices_release_lease_charges_on_delete
  BEFORE DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.release_lease_charges_for_invoice();
