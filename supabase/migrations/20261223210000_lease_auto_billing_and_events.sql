-- OEV Leases: automatic rent, event requests for every lessee, automatic
-- extra-charge invoices, week / month calendar (ClickUp 1dfqjx71hkt, Luis
-- 2026-12-23).
--
--   1. Rent. The recurring invoice a lessee already has (lease_tenants.
--      rent_invoice_id) becomes the only rent schedule, and it reads the
--      amount and the due day from the lease that covers that month. Editing a
--      lease re-syncs it. The database refuses a second rent invoice for the
--      same month (invoices_one_rent_per_month).
--      process-recurring-invoices does not change: the child invoice gets its
--      amount in a BEFORE INSERT trigger, and claim_recurring_invoice moves
--      the schedule to the next month the lease really bills.
--   2. Events ("socials" in the table names) are open to every lessee.
--   3. approve_lease_request: decision + charge + invoice row in one
--      transaction, with the total the admin saw. The email goes out after.
--   4. _lease_calendar: a lessee's own entries (pending ones marked) and other
--      people's time as plain "busy" spans, without names.

-- ---------------------------------------------------------------------------
-- 1. Rent: columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.leases
  ADD COLUMN IF NOT EXISTS rent_auto_invoice boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS rent_send_day smallint,
  ADD COLUMN IF NOT EXISTS rent_waived_months date[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS event_price numeric(10,2);
ALTER TABLE public.leases DROP CONSTRAINT IF EXISTS leases_rent_send_day_check;
ALTER TABLE public.leases ADD CONSTRAINT leases_rent_send_day_check
  CHECK (rent_send_day IS NULL OR rent_send_day BETWEEN 1 AND 28);
ALTER TABLE public.leases DROP CONSTRAINT IF EXISTS leases_event_price_check;
ALTER TABLE public.leases ADD CONSTRAINT leases_event_price_check
  CHECK (event_price IS NULL OR event_price >= 0);
COMMENT ON COLUMN public.leases.rent_send_day IS
  'Day the rent invoice goes out. Later than rent_due_day = the month before (25 for rent due the 1st). NULL = on the due day.';
COMMENT ON COLUMN public.leases.rent_waived_months IS 'First day of each month with no rent.';
COMMENT ON COLUMN public.leases.event_price IS 'Flat price per approved event. NULL = not in the contract.';

ALTER TABLE public.lease_tenants
  ADD COLUMN IF NOT EXISTS rent_invoice_id uuid REFERENCES public.invoices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rent_billed_through date;
CREATE UNIQUE INDEX IF NOT EXISTS lease_tenants_rent_invoice_uidx
  ON public.lease_tenants (rent_invoice_id) WHERE rent_invoice_id IS NOT NULL;
COMMENT ON COLUMN public.lease_tenants.rent_billed_through IS
  'First day of the last rent month already handled (sent, waived or billed by hand). The next rent is after it.';

ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS rent_month date;
CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_rent_per_month
  ON public.invoices (lease_tenant_id, rent_month)
  WHERE rent_month IS NOT NULL AND payment_status NOT IN ('void', 'cancelled');

-- ---------------------------------------------------------------------------
-- 2. Rent: which month is next, from which lease, when and how much.
--    NULL = nothing to bill. p_preview_lease answers "what would THIS lease
--    send next", also while it is a draft or its switch is off.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._lease_rent_next(p_tenant uuid, p_from date, p_preview_lease uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_month date := date_trunc('month', p_from)::date;
  v_l public.leases%ROWTYPE;
  v_send_day integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.lease_tenants t WHERE t.id = p_tenant AND t.status <> 'former') THEN
    RETURN NULL;
  END IF;
  FOR i IN 0..59 LOOP
    SELECT l.* INTO v_l FROM public.leases l
     WHERE l.tenant_id = p_tenant
       AND l.rent_due_day IS NOT NULL AND COALESCE(l.monthly_rent, 0) > 0
       AND (l.id = p_preview_lease
            OR (l.rent_auto_invoice AND l.status IN ('signed', 'out_for_signature')))
       AND (l.term_start IS NULL OR l.term_start <= v_month + (l.rent_due_day - 1))
       AND (l.term_end IS NULL OR l.term_end >= v_month + (l.rent_due_day - 1))
     ORDER BY (l.id = p_preview_lease) DESC NULLS LAST, (l.status = 'signed') DESC, l.term_start DESC NULLS LAST, l.id
     LIMIT 1;
    IF FOUND AND NOT (v_month = ANY (v_l.rent_waived_months))
       AND (p_preview_lease IS NULL OR v_l.id = p_preview_lease) THEN
      v_send_day := COALESCE(v_l.rent_send_day, v_l.rent_due_day);
      RETURN jsonb_build_object(
        'lease_id', v_l.id,
        'rent_month', v_month,
        'due_date', v_month + (v_l.rent_due_day - 1),
        'send_day', v_send_day,
        'send_at', public.recurring_month_occurrence(
          CASE WHEN v_send_day <= v_l.rent_due_day THEN v_month ELSE (v_month - interval '1 month')::date END, v_send_day),
        'amount', v_l.monthly_rent);
    END IF;
    v_month := (v_month + interval '1 month')::date;
  END LOOP;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._lease_rent_next(uuid, date, uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Rent: write the next month on the lessee's recurring invoice.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._sync_lease_rent(p_tenant uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_t public.lease_tenants%ROWTYPE;
  v_inv public.invoices%ROWTYPE;
  v_from date;
  v_next jsonb;
  v_amount numeric;
  v_items jsonb;
  v_fee numeric;
BEGIN
  SELECT * INTO v_t FROM public.lease_tenants WHERE id = p_tenant FOR NO KEY UPDATE;
  IF NOT FOUND OR v_t.rent_invoice_id IS NULL THEN RETURN; END IF;
  SELECT * INTO v_inv FROM public.invoices WHERE id = v_t.rent_invoice_id FOR UPDATE;
  IF NOT FOUND OR v_inv.payment_status = 'void' OR v_inv.voided_at IS NOT NULL THEN RETURN; END IF;

  -- Stopped by hand (Stop recurring keeps the date): only the switch restarts it.
  IF NOT v_inv.recurring_active AND v_inv.recurring_next_send_at IS NOT NULL THEN RETURN; END IF;

  v_from := COALESCE((v_t.rent_billed_through + interval '1 month')::date, date_trunc('month', public._lease_today())::date);
  -- Starting again after a stop never bills the months it was stopped.
  IF NOT v_inv.recurring_active THEN
    v_from := GREATEST(v_from, date_trunc('month', public._lease_today())::date);
  END IF;

  -- A month whose invoice already went out, was paid or was voided is done.
  LOOP
    v_next := public._lease_rent_next(p_tenant, v_from);
    EXIT WHEN v_next IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.invoices c
       WHERE c.recurring_parent_id = v_inv.id AND c.rent_month = (v_next->>'rent_month')::date
         AND (c.email_sent_at IS NOT NULL OR c.paid_at IS NOT NULL OR c.payment_status IN ('paid', 'processing', 'void')));
    UPDATE public.lease_tenants SET rent_billed_through = (v_next->>'rent_month')::date WHERE id = p_tenant;
    v_from := ((v_next->>'rent_month')::date + interval '1 month')::date;
  END LOOP;

  IF EXISTS (SELECT 1 FROM public.invoices c
              WHERE c.recurring_parent_id = v_inv.id AND c.rent_month = (v_next->>'rent_month')::date
                AND c.email_sent_at IS NULL AND c.recurring_send_claimed_at > now() - interval '2 minutes') THEN
    RAISE EXCEPTION 'The rent invoice is being emailed right now. Try again in two minutes.';
  END IF;
  IF v_next IS NULL THEN
    UPDATE public.invoices SET recurring_active = false, recurring_next_send_at = NULL
     WHERE id = v_inv.id AND (recurring_active OR recurring_next_send_at IS NOT NULL);
    RETURN;
  END IF;

  IF NOT v_inv.recurring_active THEN
    UPDATE public.lease_tenants SET rent_billed_through = (v_from - interval '1 month')::date WHERE id = p_tenant;
  END IF;

  v_amount := (v_next->>'amount')::numeric;
  v_items := jsonb_build_array(jsonb_build_object(
    'label', COALESCE(v_inv.line_items->0->>'label', 'Monthly rent'), 'amount', v_amount));
  v_fee := round(v_amount * COALESCE(v_inv.processing_fee_pct, 0) / 100, 2);
  -- Money only on a pure template: an invoice someone was billed for keeps its amount.
  UPDATE public.invoices SET
    amount = v_amount, subtotal = v_amount, discount_type = NULL, discount_value = NULL, discount_amount = 0,
    line_items = v_items, processing_fee = v_fee, total_charged = v_amount + v_fee
  WHERE id = v_inv.id AND recurring_template_only AND paid_at IS NULL;
  UPDATE public.invoices SET
    recurring_interval_days = 30,
    recurring_day_of_month = (v_next->>'send_day')::smallint,
    recurring_next_send_at = (v_next->>'send_at')::timestamptz,
    recurring_active = true
  WHERE id = v_inv.id;

  -- An invoice already created for that month but never emailed (failed send)
  -- follows the lease too.
  UPDATE public.invoices SET
    amount = v_amount, subtotal = v_amount, line_items = v_items,
    recurring_period = (v_next->>'send_at')::timestamptz
  WHERE recurring_parent_id = v_inv.id AND rent_month = (v_next->>'rent_month')::date
    AND email_sent_at IS NULL AND paid_at IS NULL AND payment_status IN ('pending', 'expired')
    AND (amount <> v_amount OR recurring_period IS DISTINCT FROM (v_next->>'send_at')::timestamptz);
END;
$$;
REVOKE ALL ON FUNCTION public._sync_lease_rent(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.leases_sync_rent()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF TG_TABLE_NAME = 'lease_tenants' THEN
    PERFORM public._sync_lease_rent(NEW.id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public._sync_lease_rent(OLD.tenant_id);
  ELSE
    PERFORM public._sync_lease_rent(NEW.tenant_id);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.leases_sync_rent() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Rent: the monthly invoice takes its amount from the lease as it is
--    created, and nobody can put a second schedule next to this one.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.invoices_rent_from_lease()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_t public.lease_tenants%ROWTYPE;
  v_next jsonb;
BEGIN
  IF NEW.recurring_parent_id IS NULL THEN
    IF NEW.is_recurring AND NEW.lease_tenant_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.lease_tenants t JOIN public.invoices i ON i.id = t.rent_invoice_id
          WHERE t.id = NEW.lease_tenant_id AND i.recurring_active) THEN
      RAISE EXCEPTION 'This lessee already has automatic rent. Change it on the lease (Leases, Contract tab) instead of adding a second repeating invoice.';
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO v_t FROM public.lease_tenants WHERE rent_invoice_id = NEW.recurring_parent_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;

  v_next := public._lease_rent_next(v_t.id,
    COALESCE((v_t.rent_billed_through + interval '1 month')::date, date_trunc('month', public._lease_today())::date));
  IF v_next IS NULL OR (v_next->>'send_at')::timestamptz IS DISTINCT FROM NEW.recurring_period THEN
    RAISE EXCEPTION 'The lease changed while its rent invoice was being created. Nothing was sent; the next run uses the new terms.';
  END IF;

  NEW.rent_month := (v_next->>'rent_month')::date;
  NEW.lease_tenant_id := v_t.id;
  NEW.amount := (v_next->>'amount')::numeric;
  NEW.subtotal := NEW.amount;
  NEW.discount_type := NULL;
  NEW.discount_value := NULL;
  NEW.discount_amount := 0;
  NEW.line_items := jsonb_build_array(jsonb_build_object(
    'label', COALESCE(NEW.line_items->0->>'label', 'Monthly rent'), 'amount', NEW.amount));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.invoices_rent_from_lease() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS invoices_rent_from_lease ON public.invoices;
CREATE TRIGGER invoices_rent_from_lease BEFORE INSERT ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.invoices_rent_from_lease();

-- A rent invoice whose email failed, then paid by hand or voided: that month is
-- done, so the schedule moves on instead of retrying it forever.
CREATE OR REPLACE FUNCTION public.invoices_rent_settled()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM public._sync_lease_rent(t.id) FROM public.lease_tenants t WHERE t.rent_invoice_id = NEW.recurring_parent_id;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.invoices_rent_settled() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS invoices_rent_settled ON public.invoices;
CREATE TRIGGER invoices_rent_settled AFTER UPDATE OF payment_status, paid_at ON public.invoices
  FOR EACH ROW WHEN (NEW.rent_month IS NOT NULL AND NEW.email_sent_at IS NULL
    AND (NEW.paid_at IS NOT NULL OR NEW.payment_status IN ('paid', 'void'))
    AND OLD.payment_status IS DISTINCT FROM NEW.payment_status)
  EXECUTE FUNCTION public.invoices_rent_settled();

-- After the email went out: next month the lease bills. Other recurring
-- invoices keep the calendar-month / interval rule.
CREATE OR REPLACE FUNCTION public.claim_recurring_invoice(p_invoice_id uuid, p_expected_next_send timestamptz)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_claimed int;
  v_tenant uuid;
  v_month date;
BEGIN
  SELECT id INTO v_tenant FROM public.lease_tenants WHERE rent_invoice_id = p_invoice_id FOR NO KEY UPDATE;
  IF FOUND THEN
    UPDATE public.invoices SET recurring_last_sent_at = now()
     WHERE id = p_invoice_id AND recurring_active AND recurring_next_send_at = p_expected_next_send;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT rent_month INTO v_month FROM public.invoices
     WHERE recurring_parent_id = p_invoice_id AND recurring_period = p_expected_next_send
       AND rent_month IS NOT NULL AND payment_status <> 'cancelled';
    IF v_month IS NULL THEN
      RAISE EXCEPTION 'No rent invoice found for this send date';
    END IF;
    UPDATE public.lease_tenants SET rent_billed_through = GREATEST(COALESCE(rent_billed_through, v_month), v_month)
     WHERE id = v_tenant;
    PERFORM public._sync_lease_rent(v_tenant);
    RETURN true;
  END IF;

  UPDATE public.invoices
  SET recurring_next_send_at = CASE
        WHEN recurring_day_of_month IS NOT NULL THEN
          public.recurring_month_occurrence(
            (date_trunc('month', now() AT TIME ZONE 'America/New_York')
              + interval '1 month')::date,
            recurring_day_of_month
          )
        ELSE (
          (recurring_next_send_at AT TIME ZONE 'America/New_York')::date
            + (
                GREATEST(
                  1,
                  floor(
                    (
                      (now() AT TIME ZONE 'America/New_York')::date
                      - (recurring_next_send_at AT TIME ZONE 'America/New_York')::date
                    )::numeric / recurring_interval_days
                  )::int + 1
                ) * recurring_interval_days
              ) * interval '1 day'
            + interval '15 hours'
        ) AT TIME ZONE 'America/New_York'
      END,
      recurring_last_sent_at = now()
  WHERE id = p_invoice_id
    AND recurring_active = true
    AND recurring_interval_days >= 1
    AND recurring_next_send_at = p_expected_next_send;

  GET DIAGNOSTICS v_claimed = ROW_COUNT;
  RETURN v_claimed = 1;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Small patches to functions that already exist. Each one stops the
--    migration if the text it expects is not there.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.patch_fn(p_fn regprocedure, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_def text := pg_get_functiondef(p_fn);
BEGIN
  IF position(p_new IN v_def) > 0 THEN RETURN; END IF;
  IF (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old) <> 1 THEN
    RAISE EXCEPTION 'patch %: expected text not found exactly once: %', p_fn, left(p_old, 80);
  END IF;
  EXECUTE replace(v_def, p_old, p_new);
END;
$$;

-- The last rent invoice of a lease stops its schedule. An invoice that was
-- already emailed must still be resendable after that.
SELECT pg_temp.patch_fn('public.persist_invoice_session(uuid,text,text,text,numeric,numeric,numeric,numeric)'::regprocedure,
  'IF v_inv.recurring_parent_id IS NOT NULL THEN',
  'IF v_inv.recurring_parent_id IS NOT NULL AND v_inv.email_sent_at IS NULL THEN');

SELECT pg_temp.patch_fn('public.set_recurring_day_of_month(uuid,integer)'::regprocedure,
  E'  SELECT recurring_last_sent_at\n  INTO v_last_sent',
  E'  IF EXISTS (SELECT 1 FROM public.lease_tenants WHERE rent_invoice_id = p_invoice_id) THEN\n    RAISE EXCEPTION ''This is automatic rent. Change the send day on the lease (Leases, Contract tab).'';\n  END IF;\n\n  SELECT recurring_last_sent_at\n  INTO v_last_sent');

-- ---------------------------------------------------------------------------
-- 6. Rent: the switch on the Contract tab, and what it shows.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_lease_rent_auto(p_lease uuid, p_on boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_l public.leases%ROWTYPE;
  v_t public.lease_tenants%ROWTYPE;
  v_inv public.invoices%ROWTYPE;
  v_have boolean;
  v_from date;
  v_next jsonb;
  v_to text;
  v_cc text[];
  v_id uuid;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can change automatic rent';
  END IF;
  SELECT * INTO v_l FROM public.leases WHERE id = p_lease FOR UPDATE;
  IF NOT FOUND OR p_on IS NULL THEN RAISE EXCEPTION 'Lease not found'; END IF;
  SELECT * INTO v_t FROM public.lease_tenants WHERE id = v_l.tenant_id FOR NO KEY UPDATE;

  IF NOT p_on THEN
    UPDATE public.leases SET rent_auto_invoice = false WHERE id = p_lease;
    RETURN;
  END IF;

  IF COALESCE(v_l.monthly_rent, 0) < 1 OR v_l.rent_due_day IS NULL THEN
    RAISE EXCEPTION 'Set the monthly rent and the due day on the lease first';
  END IF;

  SELECT * INTO v_inv FROM public.invoices
   WHERE id = v_t.rent_invoice_id AND payment_status <> 'void' AND voided_at IS NULL FOR UPDATE;
  v_have := FOUND;

  IF NOT v_have OR NOT v_inv.recurring_active THEN
    -- First rent = the first one not billed yet that is due today or later.
    v_from := GREATEST(COALESCE((v_t.rent_billed_through + interval '1 month')::date, '-infinity'::date),
                       date_trunc('month', public._lease_today())::date);
    LOOP
      v_next := public._lease_rent_next(v_t.id, v_from, p_lease);
      EXIT WHEN v_next IS NULL OR (v_next->>'due_date')::date >= public._lease_today();
      v_from := ((v_next->>'rent_month')::date + interval '1 month')::date;
    END LOOP;
    UPDATE public.lease_tenants SET rent_billed_through = (v_from - interval '1 month')::date WHERE id = v_t.id;
  END IF;

  IF NOT v_have THEN
    IF EXISTS (SELECT 1 FROM public.invoices i WHERE i.lease_tenant_id = v_t.id AND i.is_recurring
                  AND i.recurring_parent_id IS NULL AND i.recurring_active) THEN
      RAISE EXCEPTION 'This lessee has another repeating invoice running. Stop it on the Invoices page first.';
    END IF;
    SELECT (array_agg(lower(btrim(c.email)) ORDER BY c.created_at, c.id))[1],
           (array_agg(lower(btrim(c.email)) ORDER BY c.created_at, c.id))[2:6]
      INTO v_to, v_cc
      FROM public.lease_contacts c
     WHERE c.tenant_id = v_t.id AND c.receives_invoices AND NULLIF(btrim(c.email), '') IS NOT NULL;
    IF v_to IS NULL THEN
      RAISE EXCEPTION 'Mark a contact with an email as "Gets invoices" first';
    END IF;
    INSERT INTO public.invoices (title, amount, subtotal, line_items, customer_email, customer_name, cc_emails,
                                 lease_tenant_id, payment_method_mode, is_recurring, recurring_template_only,
                                 recurring_day_of_month, recurring_active, created_by)
    VALUES (COALESCE(v_t.dba, v_t.legal_name) || ' Monthly Rent', v_l.monthly_rent, v_l.monthly_rent,
            jsonb_build_array(jsonb_build_object('label', format('Monthly rent (due on day %s)', v_l.rent_due_day),
                                                 'amount', v_l.monthly_rent)),
            v_to, CASE WHEN v_t.dba IS NOT NULL THEN format('%s (%s)', v_t.legal_name, v_t.dba) ELSE v_t.legal_name END,
            COALESCE(v_cc, '{}'), v_t.id, 'choice', true, true,
            COALESCE(v_l.rent_send_day, v_l.rent_due_day), false, auth.uid())
    RETURNING id INTO v_id;
    UPDATE public.lease_tenants SET rent_invoice_id = v_id WHERE id = v_t.id;
  END IF;

  -- No date on a stopped schedule = the lease may start it again.
  UPDATE public.invoices i SET recurring_next_send_at = NULL
    FROM public.lease_tenants t
   WHERE t.id = v_t.id AND i.id = t.rent_invoice_id AND NOT i.recurring_active;
  -- The trigger on leases syncs the schedule.
  UPDATE public.leases SET rent_auto_invoice = true WHERE id = p_lease;
END;
$$;
REVOKE ALL ON FUNCTION public.set_lease_rent_auto(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_lease_rent_auto(uuid, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.lease_rent_status(p_tenant uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_t public.lease_tenants%ROWTYPE;
  v_from date;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can see automatic rent';
  END IF;
  SELECT * INTO v_t FROM public.lease_tenants WHERE id = p_tenant;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_from := COALESCE((v_t.rent_billed_through + interval '1 month')::date, date_trunc('month', public._lease_today())::date);
  RETURN jsonb_build_object(
    'billed_through', v_t.rent_billed_through,
    'invoice', (SELECT jsonb_build_object('id', i.id, 'number', i.invoice_number, 'active', i.recurring_active,
                        'next_send_at', i.recurring_next_send_at, 'to', i.customer_email, 'cc', i.cc_emails,
                        'mode', i.payment_method_mode, 'last_error', i.recurring_last_error)
                  FROM public.invoices i
                 WHERE i.id = v_t.rent_invoice_id AND i.payment_status <> 'void' AND i.voided_at IS NULL),
    -- What each lease would send next, whether or not its switch is on.
    -- Switching on never bills a rent whose due date already passed.
    'leases', (SELECT COALESCE(jsonb_object_agg(l.id,
                 CASE WHEN (n.x->>'due_date')::date < public._lease_today() AND NOT EXISTS (
                             SELECT 1 FROM public.invoices i WHERE i.id = v_t.rent_invoice_id AND i.recurring_active)
                      THEN public._lease_rent_next(p_tenant, (date_trunc('month', public._lease_today()) + interval '1 month')::date, l.id)
                      ELSE n.x END), '{}'::jsonb)
                 FROM public.leases l
                 CROSS JOIN LATERAL (SELECT public._lease_rent_next(p_tenant,
                   GREATEST(v_from, date_trunc('month', public._lease_today())::date), l.id) x) n
                WHERE l.tenant_id = p_tenant));
END;
$$;
REVOKE ALL ON FUNCTION public.lease_rent_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lease_rent_status(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Rent: move the two running invoices into the new setup. Their next send
--    (Dec 25 at $1,300, Jan 2 at $1,000) must come out exactly the same, or
--    the migration stops.
-- ---------------------------------------------------------------------------
UPDATE public.leases SET rent_auto_invoice = true, rent_send_day = 25, rent_waived_months = '{2026-12-01}'
 WHERE id = '0558a562-f105-4fc3-ac30-41d6a9f17bce';
UPDATE public.leases SET rent_auto_invoice = true, rent_send_day = 2
 WHERE id IN ('b73a6309-58b4-4d2c-a824-0e1758bee2fd', 'af8137a1-7dfa-45cc-9d22-b4911f82dd65');

DO $$
DECLARE r record; v_before record; v_after record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('dc1ab772-4152-4b18-ac23-c8f8a5a470c7'::uuid, '21193e15-ecf6-4f66-9a2d-b7f627e45581'::uuid),
      ('796613fa-65e6-45aa-91b4-a32c1c4b5e72'::uuid, '44551eae-ce6d-47ad-8ee4-2260b75f2d06'::uuid)) v(tenant, inv) LOOP
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.lease_tenants WHERE id = r.tenant AND rent_invoice_id IS NULL)
               OR NOT EXISTS (SELECT 1 FROM public.invoices WHERE id = r.inv AND recurring_active);
    SELECT amount, line_items, total_charged, recurring_next_send_at, recurring_day_of_month INTO v_before FROM public.invoices WHERE id = r.inv;
    UPDATE public.lease_tenants SET rent_invoice_id = r.inv, rent_billed_through = '2026-12-01' WHERE id = r.tenant;
    PERFORM public._sync_lease_rent(r.tenant);
    SELECT amount, line_items, total_charged, recurring_next_send_at, recurring_day_of_month INTO v_after FROM public.invoices WHERE id = r.inv;
    IF v_before IS DISTINCT FROM v_after THEN
      RAISE EXCEPTION 'Rent schedule % would change: % -> %', r.inv, v_before, v_after;
    END IF;
  END LOOP;
END;
$$;

DROP TRIGGER IF EXISTS leases_sync_rent ON public.leases;
CREATE TRIGGER leases_sync_rent AFTER INSERT OR UPDATE OR DELETE ON public.leases
  FOR EACH ROW EXECUTE FUNCTION public.leases_sync_rent();
DROP TRIGGER IF EXISTS lease_tenants_sync_rent ON public.lease_tenants;
CREATE TRIGGER lease_tenants_sync_rent AFTER UPDATE OF status ON public.lease_tenants
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.leases_sync_rent();

-- ---------------------------------------------------------------------------
-- 8. Events for every lessee
-- ---------------------------------------------------------------------------
ALTER TABLE public.lease_tenants ALTER COLUMN allows_socials SET DEFAULT true;
-- Today's lessees are switched on in 20261223210100, once the new Approve
-- screen is live: the old one approves an event without a charge.

-- ---------------------------------------------------------------------------
-- 9. Charges tied to the request that caused them
-- ---------------------------------------------------------------------------
ALTER TABLE public.lease_charges
  ADD COLUMN IF NOT EXISTS hours_request_id uuid REFERENCES public.lease_hours_requests(id) ON DELETE SET NULL;
DROP INDEX IF EXISTS public.lease_charges_one_fee_per_social;
CREATE UNIQUE INDEX IF NOT EXISTS lease_charges_one_per_event_request
  ON public.lease_charges (social_request_id, charge_type, allowance) WHERE social_request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS lease_charges_one_per_hours_request
  ON public.lease_charges (hours_request_id, charge_type, allowance) WHERE hours_request_id IS NOT NULL;

SELECT pg_temp.patch_fn('public.decide_lease_social_request(uuid,text,text)'::regprocedure,
  'ON CONFLICT (social_request_id) WHERE social_request_id IS NOT NULL DO NOTHING',
  'ON CONFLICT (social_request_id, charge_type, allowance) WHERE social_request_id IS NOT NULL DO NOTHING');
SELECT pg_temp.patch_fn('public.decide_lease_social_request(uuid,text,text)'::regprocedure,
  E'v_label constant text := ''Social APPROVED: D&R / lease tenant'';',
  E'v_label constant text := ''Event APPROVED: lessee'';');
SELECT pg_temp.patch_fn('public.decide_lease_social_request(uuid,text,text)'::regprocedure,
  E'''%s social cleaning fee, %s: %s''', E'''%s event cleaning fee, %s: %s''');
SELECT pg_temp.patch_fn('public.decide_lease_social_request(uuid,text,text)'::regprocedure,
  'Added when the social was approved.', 'Added when the event was approved.');

-- Cancelling an hours request takes its charges with it (free hours included),
-- like events already do. Charges on an invoice wait for that invoice's void.
SELECT pg_temp.patch_fn('public.decide_lease_hours_request(uuid,text,text)'::regprocedure,
  E'  UPDATE public.lease_hours_requests\n     SET status = p_decision',
  E'  IF p_decision <> ''approved'' THEN\n    DELETE FROM public.lease_charges WHERE hours_request_id = v_r.id AND status <> ''invoiced'';\n  END IF;\n\n  UPDATE public.lease_hours_requests\n     SET status = p_decision');

CREATE OR REPLACE FUNCTION public.release_lease_charges_for_invoice()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_invoice uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
BEGIN
  IF TG_OP = 'DELETE'
     OR (NEW.payment_status = 'void' AND OLD.payment_status IS DISTINCT FROM 'void')
     OR (NEW.voided_at IS NOT NULL AND OLD.voided_at IS NULL) THEN
    -- The request behind it was cancelled: nothing left to bill.
    DELETE FROM public.lease_charges c
     WHERE c.invoice_id = v_invoice AND c.status = 'invoiced'
       AND (EXISTS (SELECT 1 FROM public.lease_social_requests r WHERE r.id = c.social_request_id AND r.status = 'cancelled')
            OR EXISTS (SELECT 1 FROM public.lease_hours_requests h WHERE h.id = c.hours_request_id AND h.status = 'cancelled'));
    UPDATE public.lease_charges SET status = 'unbilled', invoice_id = NULL
     WHERE invoice_id = v_invoice AND status = 'invoiced';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- ---------------------------------------------------------------------------
-- 10. What approving a request will charge, from that lessee's contract
--     p_kind: 'event' (lease_social_requests) or 'hours' (lease_hours_requests)
--     p_hours: extra hours to count, NULL = the contract default for the kind
--     p_amount: price for the part the contract has no price for
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._lease_request_charge_plan(
  p_kind text, p_id uuid, p_hours numeric DEFAULT NULL, p_amount numeric DEFAULT NULL, p_no_charge boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_tenant uuid; v_day date; v_start time; v_end time; v_next boolean; v_hours_kind text; v_name text;
  v_l public.leases%ROWTYPE;
  v_has_lease boolean;
  v_minutes integer := 0;
  v_regular integer := 0;
  v_default numeric := 0;
  v_hours numeric;
  v_used numeric := 0;
  v_free numeric := 0;
  v_billed numeric := 0;
  v_missing boolean := false;
  v_missing_event boolean := false;
  v_lines jsonb := '[]'::jsonb;
  v_total numeric;
  v_when text;
  v_to text; v_cc text[];
BEGIN
  IF p_kind = 'event' THEN
    SELECT tenant_id, event_date, start_time, end_time, ends_next_day, event_name
      INTO v_tenant, v_day, v_start, v_end, v_next, v_name
      FROM public.lease_social_requests WHERE id = p_id;
  ELSIF p_kind = 'hours' THEN
    SELECT tenant_id, start_date, start_time, end_time, ends_next_day, kind
      INTO v_tenant, v_day, v_start, v_end, v_next, v_hours_kind
      FROM public.lease_hours_requests WHERE id = p_id;
  ELSE
    RAISE EXCEPTION 'Unknown request type %', p_kind;
  END IF;
  IF v_tenant IS NULL THEN RAISE EXCEPTION 'Request not found'; END IF;

  -- Same choice as rent: signed or sent for signature, and covering that day.
  -- A draft never prices an invoice.
  SELECT l.* INTO v_l FROM public.leases l
   WHERE l.tenant_id = v_tenant AND l.status IN ('signed', 'out_for_signature')
     AND (l.term_start IS NULL OR l.term_start <= v_day) AND (l.term_end IS NULL OR l.term_end >= v_day)
   ORDER BY (l.status = 'signed') DESC, l.term_start DESC NULLS LAST, l.id LIMIT 1;
  v_has_lease := v_l.id IS NOT NULL;

  IF v_start IS NOT NULL AND v_end IS NOT NULL THEN
    v_minutes := extract(epoch FROM (v_end - v_start))::integer / 60 + CASE WHEN v_next THEN 1440 ELSE 0 END;
    IF v_end = '23:59'::time THEN v_minutes := v_minutes + 1; END IF;
  END IF;
  v_when := to_char(v_day, 'Mon FMDD, YYYY')
    || CASE WHEN v_start IS NOT NULL THEN format(', %s to %s', to_char(v_start, 'FMHH12:MI AM'), to_char(v_end, 'FMHH12:MI AM')) ELSE '' END;

  IF v_hours_kind = 'extra' THEN
    v_default := ceil(v_minutes / 15.0) / 4;
  ELSIF v_hours_kind = 'change' THEN
    -- Only the time beyond their usual hours that day is extra.
    SELECT COALESCE(sum(CASE WHEN (r->>'all_day')::boolean THEN 1440 ELSE
             extract(epoch FROM ((r->>'end')::time - (r->>'start')::time))::integer / 60
             + CASE WHEN (r->>'end')::time <= (r->>'start')::time THEN 1440 ELSE 0 END
             + CASE WHEN r->>'end' = '23:59' THEN 1 ELSE 0 END END), 0) INTO v_regular
      FROM jsonb_array_elements(public._lease_regular_hours(v_tenant, v_day, v_day)) r;
    v_default := GREATEST(ceil((v_minutes - v_regular) / 15.0) / 4, 0);
  END IF;

  v_hours := COALESCE(p_hours, v_default);
  IF v_hours < 0 OR v_hours > 24 OR v_hours * 4 <> trunc(v_hours * 4) THEN
    RAISE EXCEPTION 'Hours must be between 0 and 24, in quarter hours';
  END IF;
  IF p_amount IS NOT NULL AND (p_amount < 1 OR p_amount > 20000 OR p_amount <> round(p_amount, 2)) THEN
    RAISE EXCEPTION 'The amount must be between $1 and $20,000';
  END IF;

  IF NOT COALESCE(p_no_charge, false) THEN
    IF p_kind = 'event' THEN
      IF NOT v_has_lease OR (v_l.event_price IS NULL AND v_l.weekend_social_fee IS NULL) THEN
        v_missing := true;
        v_missing_event := true;
      ELSE
        IF COALESCE(v_l.event_price, 0) > 0 THEN
          v_lines := v_lines || jsonb_build_object('charge_type', 'other', 'description', left(format('Event, %s: %s', v_when, v_name), 300),
            'quantity', 1, 'unit_amount', v_l.event_price, 'allowance', false);
        END IF;
        IF extract(isodow FROM v_day) IN (5, 6) AND COALESCE(v_l.weekend_social_fee, 0) > 0 THEN
          v_lines := v_lines || jsonb_build_object('charge_type', 'cleaning',
            'description', left(format('%s event cleaning fee, %s: %s', to_char(v_day, 'FMDay'), to_char(v_day, 'Mon FMDD, YYYY'), v_name), 300),
            'quantity', 1, 'unit_amount', v_l.weekend_social_fee, 'allowance', false);
        END IF;
      END IF;
    END IF;

    IF v_hours > 0 THEN
      SELECT COALESCE(sum(quantity), 0) INTO v_used FROM public.lease_charges
       WHERE tenant_id = v_tenant AND allowance
         AND charge_date >= date_trunc('month', v_day)::date
         AND charge_date < (date_trunc('month', v_day) + interval '1 month')::date;
      v_free := LEAST(v_hours, GREATEST(COALESCE(v_l.included_extra_hours, 0) - v_used, 0));
      v_billed := ceil(v_hours - v_free);
      IF v_free > 0 THEN
        v_lines := v_lines || jsonb_build_object('charge_type', 'extra_hours', 'description', 'Extra time ' || v_when,
          'quantity', v_free, 'unit_amount', 0, 'allowance', true);
      END IF;
      IF v_billed > 0 THEN
        IF v_l.extra_hour_rate IS NULL THEN
          v_missing := true;
        ELSE
          v_lines := v_lines || jsonb_build_object('charge_type', 'extra_hours', 'description', 'Extra time ' || v_when,
            'quantity', v_billed, 'unit_amount', v_l.extra_hour_rate, 'allowance', false);
        END IF;
      END IF;
    END IF;

    IF v_missing AND p_amount IS NOT NULL THEN
      v_lines := v_lines || jsonb_build_object('charge_type', CASE WHEN v_missing_event THEN 'other' ELSE 'extra_hours' END,
        'description', left(CASE WHEN v_missing_event THEN format('Event, %s: %s', v_when, v_name) ELSE 'Extra time ' || v_when END, 300),
        'quantity', 1, 'unit_amount', p_amount, 'allowance', false);
    END IF;
  END IF;

  SELECT COALESCE(sum((x->>'quantity')::numeric * (x->>'unit_amount')::numeric), 0) INTO v_total
    FROM jsonb_array_elements(v_lines) x;
  SELECT (array_agg(lower(btrim(c.email)) ORDER BY c.created_at, c.id))[1],
         (array_agg(lower(btrim(c.email)) ORDER BY c.created_at, c.id))[2:6]
    INTO v_to, v_cc
    FROM public.lease_contacts c
   WHERE c.tenant_id = v_tenant AND c.receives_invoices AND NULLIF(btrim(c.email), '') IS NOT NULL;

  RETURN jsonb_build_object(
    'tenant_id', v_tenant, 'lease_id', v_l.id, 'lease_title', v_l.title, 'lease_status', v_l.status,
    'charge_date', v_day, 'when', v_when,
    'hours_default', v_default, 'hours', v_hours, 'free_hours', v_free, 'billed_hours', v_billed,
    'rate', v_l.extra_hour_rate, 'included_hours', COALESCE(v_l.included_extra_hours, 0),
    'free_used', v_used,
    'price_missing', v_missing, 'needs_price', v_missing AND p_amount IS NULL,
    'lines', v_lines, 'total', round(v_total, 2),
    'to', v_to, 'cc', COALESCE(to_jsonb(v_cc), '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public._lease_request_charge_plan(text, uuid, numeric, numeric, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.preview_lease_request_charge(
  p_kind text, p_id uuid, p_hours numeric DEFAULT NULL, p_amount numeric DEFAULT NULL, p_no_charge boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can see what a request charges';
  END IF;
  RETURN public._lease_request_charge_plan(p_kind, p_id, p_hours, p_amount, p_no_charge);
END;
$$;
REVOKE ALL ON FUNCTION public.preview_lease_request_charge(text, uuid, numeric, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_lease_request_charge(text, uuid, numeric, numeric, boolean) TO authenticated, service_role;

-- Calendar, charge and invoice in one transaction. Returns the invoice for
-- create-invoice to email; NULL when nothing is charged or nobody at the
-- lessee gets invoices (the charge then waits as unbilled).
CREATE OR REPLACE FUNCTION public.approve_lease_request(
  p_kind text, p_id uuid, p_note text, p_hours numeric, p_amount numeric, p_no_charge boolean, p_expected_total numeric)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_tenant public.lease_tenants%ROWTYPE;
  v_tenant_id uuid;
  v_day date;
  v_plan jsonb;
  v_total numeric;
  v_x jsonb;
  v_items jsonb := '[]'::jsonb;
  v_inv uuid;
  v_number text;
  v_session uuid := gen_random_uuid();
  v_what text;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can approve a request';
  END IF;
  IF p_kind = 'event' THEN
    SELECT tenant_id, event_date, 'Event' INTO v_tenant_id, v_day, v_what
      FROM public.lease_social_requests WHERE id = p_id AND status = 'pending' FOR UPDATE;
  ELSIF p_kind = 'hours' THEN
    SELECT tenant_id, start_date, CASE kind WHEN 'extra' THEN 'Extra hours' WHEN 'change' THEN 'Different hours' ELSE 'Closed' END
      INTO v_tenant_id, v_day, v_what
      FROM public.lease_hours_requests WHERE id = p_id AND status = 'pending' FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'Unknown request type %', p_kind;
  END IF;
  IF v_tenant_id IS NULL THEN RAISE EXCEPTION 'This request is no longer pending. Reload the page.'; END IF;
  SELECT * INTO v_tenant FROM public.lease_tenants WHERE id = v_tenant_id;

  -- Same lock as add_lease_extra_hours: the free hours are handed out once.
  PERFORM pg_advisory_xact_lock(hashtext('lease_extra_hours:' || v_tenant_id::text || ':' || date_trunc('month', v_day)::date::text));

  v_plan := public._lease_request_charge_plan(p_kind, p_id, p_hours, p_amount, p_no_charge);
  IF (v_plan->>'needs_price')::boolean THEN
    RAISE EXCEPTION 'The contract has no price for this. Type the amount, or choose not to charge.';
  END IF;
  v_total := (v_plan->>'total')::numeric;
  IF p_expected_total IS NULL OR v_total <> p_expected_total THEN
    RAISE EXCEPTION 'The amount is now $%, not $%. Check it and approve again.', v_total, COALESCE(p_expected_total, 0);
  END IF;

  IF p_kind = 'event' THEN
    PERFORM public.decide_lease_social_request(p_id, 'approved', p_note);
    -- It adds the weekend fee by itself; the plan below already has it.
    DELETE FROM public.lease_charges WHERE social_request_id = p_id AND status = 'unbilled';
  ELSE
    PERFORM public.decide_lease_hours_request(p_id, 'approved', p_note);
  END IF;

  IF v_total > 0 AND v_plan->>'to' IS NOT NULL THEN
    SELECT jsonb_agg(jsonb_build_object(
             'label', (x->>'description')
                      || CASE WHEN (x->>'quantity')::numeric <> 1
                              THEN format(' (%s x $%s)', x->>'quantity', to_char((x->>'unit_amount')::numeric, 'FM999990.00')) ELSE '' END,
             'amount', round((x->>'quantity')::numeric * (x->>'unit_amount')::numeric, 2)) ORDER BY o)
      INTO v_items
      FROM jsonb_array_elements(v_plan->'lines') WITH ORDINALITY q(x, o) WHERE NOT (x->>'allowance')::boolean;
    INSERT INTO public.invoices (title, description, amount, subtotal, line_items, customer_email, customer_name,
                                 cc_emails, lease_tenant_id, payment_method_mode, created_by)
    VALUES ('Extra charges - ' || COALESCE(v_tenant.dba, v_tenant.legal_name),
            format('Approved request: %s, %s.', v_what, v_plan->>'when')
              || CASE WHEN (v_plan->>'free_hours')::numeric > 0
                      THEN format(' %s free hours from your lease already taken off.', rtrim(to_char((v_plan->>'free_hours')::numeric, 'FM990.99'), '.'))
                      ELSE '' END,
            v_total, v_total, v_items, v_plan->>'to',
            CASE WHEN v_tenant.dba IS NOT NULL THEN format('%s (%s)', v_tenant.legal_name, v_tenant.dba) ELSE v_tenant.legal_name END,
            ARRAY(SELECT jsonb_array_elements_text(v_plan->'cc')), v_tenant_id, 'choice', auth.uid())
    RETURNING id, invoice_number INTO v_inv, v_number;
  END IF;

  FOR v_x IN SELECT * FROM jsonb_array_elements(v_plan->'lines') LOOP
    INSERT INTO public.lease_charges (tenant_id, lease_id, charge_date, charge_type, description, quantity, unit_amount,
                                      status, invoice_id, allowance, session_id, social_request_id, hours_request_id, notes)
    VALUES (v_tenant_id, (v_plan->>'lease_id')::uuid, v_day, v_x->>'charge_type', v_x->>'description',
            (v_x->>'quantity')::numeric, (v_x->>'unit_amount')::numeric,
            CASE WHEN (v_x->>'allowance')::boolean THEN 'waived' WHEN v_inv IS NOT NULL THEN 'invoiced' ELSE 'unbilled' END,
            CASE WHEN (v_x->>'allowance')::boolean THEN NULL ELSE v_inv END,
            (v_x->>'allowance')::boolean,
            CASE WHEN v_x->>'charge_type' = 'extra_hours' THEN v_session END,
            CASE WHEN p_kind = 'event' THEN p_id END, CASE WHEN p_kind = 'hours' THEN p_id END,
            CASE WHEN (v_x->>'allowance')::boolean THEN 'Free monthly hours' ELSE 'Added when the request was approved' END);
  END LOOP;

  RETURN jsonb_build_object('invoice_id', v_inv, 'invoice_number', v_number, 'total', v_total);
END;
$$;
REVOKE ALL ON FUNCTION public.approve_lease_request(text, uuid, text, numeric, numeric, boolean, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_lease_request(text, uuid, text, numeric, numeric, boolean, numeric) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 11. The lessee's calendar for a range of days
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._lease_calendar(p_tenant uuid, p_from date, p_to date)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH days AS (
    SELECT d::date AS d FROM generate_series(p_from, p_to, interval '1 day') d
  ), taken AS (
    SELECT days.d, int4range(0, 1440) r FROM days JOIN public.blackout_dates bd ON days.d BETWEEN bd.start_date AND bd.end_date
    UNION ALL
    SELECT b.event_date,
           CASE WHEN b.booking_type = 'daily' OR b.start_time IS NULL OR b.end_time IS NULL THEN int4range(0, 1440)
                ELSE int4range(extract(epoch FROM b.start_time)::int / 60,
                               CASE WHEN b.end_time <= b.start_time OR b.end_time >= '23:59' THEN 1440
                                    ELSE extract(epoch FROM b.end_time)::int / 60 END) END
      FROM public.bookings b
     WHERE b.event_date BETWEEN p_from AND p_to
       AND b.status NOT IN ('cancelled', 'declined') AND b.payment_status NOT IN ('failed', 'refunded')
       AND COALESCE(b.lifecycle_status, '') <> 'cancelled'
    UNION ALL
    SELECT b.event_date + 1, int4range(0, extract(epoch FROM b.end_time)::int / 60)
      FROM public.bookings b
     WHERE b.event_date + 1 BETWEEN p_from AND p_to
       AND b.booking_type <> 'daily' AND b.end_time <= b.start_time AND b.end_time > '00:00'
       AND b.status NOT IN ('cancelled', 'declined') AND b.payment_status NOT IN ('failed', 'refunded')
       AND COALESCE(b.lifecycle_status, '') <> 'cancelled'
    UNION ALL
    SELECT days.d,
           CASE WHEN ab.block_type = 'daily' OR ab.start_time IS NULL OR ab.end_time IS NULL THEN int4range(0, 1440)
                ELSE int4range(extract(epoch FROM ab.start_time)::int / 60,
                               GREATEST(CASE WHEN ab.end_time >= '23:59' THEN 1440 ELSE extract(epoch FROM ab.end_time)::int / 60 END,
                                        extract(epoch FROM ab.start_time)::int / 60)) END
      FROM public.availability_blocks ab JOIN days ON days.d BETWEEN ab.start_date AND ab.end_date
     WHERE ab.lease_tenant_id IS DISTINCT FROM p_tenant
       AND (ab.booking_id IS NULL OR EXISTS (
              SELECT 1 FROM public.bookings ob WHERE ob.id = ab.booking_id
                 AND ob.status NOT IN ('cancelled', 'declined') AND COALESCE(ob.lifecycle_status, '') <> 'cancelled'))
  ), own AS (
    SELECT days.d, range_agg(CASE WHEN ab.start_time IS NULL OR ab.end_time IS NULL OR ab.block_type = 'daily' THEN int4range(0, 1440)
             ELSE int4range(extract(epoch FROM ab.start_time)::int / 60,
                            GREATEST(CASE WHEN ab.end_time >= '23:59' THEN 1440 ELSE extract(epoch FROM ab.end_time)::int / 60 END,
                                     extract(epoch FROM ab.start_time)::int / 60)) END) r
      FROM public.availability_blocks ab JOIN days ON days.d BETWEEN ab.start_date AND ab.end_date
     WHERE ab.lease_tenant_id = p_tenant GROUP BY days.d
  ), busy AS (
    SELECT t.d, unnest(range_agg(t.r) - COALESCE((SELECT o.r FROM own o WHERE o.d = t.d), '{}'::int4multirange)) r
      FROM taken t GROUP BY t.d
  ), entries AS (
    SELECT jsonb_build_object('type', 'busy', 'status', 'approved', 'date', d, 'end_date', d,
             'start', to_char(make_time(lower(r) / 60, lower(r) % 60, 0), 'HH24:MI'),
             'end', CASE WHEN upper(r) = 1440 THEN '23:59' ELSE to_char(make_time(upper(r) / 60, upper(r) % 60, 0), 'HH24:MI') END,
             'all_day', lower(r) = 0 AND upper(r) = 1440, 'ends_next_day', false) x
      FROM busy WHERE NOT isempty(r)
    UNION ALL
    SELECT jsonb_build_object('type', 'regular', 'status', 'approved', 'date', r->>'date', 'end_date', r->>'date',
             'start', r->>'start', 'end', r->>'end', 'all_day', (r->>'all_day')::boolean,
             'ends_next_day', (r->>'end') <= (r->>'start') AND NOT (r->>'all_day')::boolean)
      FROM jsonb_array_elements(public._lease_regular_hours(p_tenant, p_from, p_to)) r
    UNION ALL
    SELECT jsonb_build_object('type', h.kind, 'status', h.status, 'date', h.start_date, 'end_date', h.end_date,
             'start', to_char(h.start_time, 'HH24:MI'), 'end', to_char(h.end_time, 'HH24:MI'),
             'all_day', h.kind = 'closed', 'ends_next_day', h.ends_next_day, 'request_id', h.id)
      FROM public.lease_hours_requests h
     WHERE h.tenant_id = p_tenant AND h.status IN ('approved', 'pending') AND h.end_date >= p_from AND h.start_date <= p_to
    UNION ALL
    SELECT jsonb_build_object('type', 'social', 'status', s.status, 'date', s.event_date, 'end_date', s.event_date,
             'start', to_char(s.start_time, 'HH24:MI'), 'end', to_char(s.end_time, 'HH24:MI'),
             'all_day', false, 'ends_next_day', s.ends_next_day, 'label', s.event_name, 'request_id', s.id)
      FROM public.lease_social_requests s
     WHERE s.tenant_id = p_tenant AND s.status IN ('approved', 'pending') AND s.event_date BETWEEN p_from AND p_to
  )
  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'date', x->>'start' NULLS FIRST, x->>'type'), '[]'::jsonb) FROM entries;
$$;
REVOKE ALL ON FUNCTION public._lease_calendar(uuid, date, date) FROM PUBLIC, anon, authenticated;

SELECT pg_temp.patch_fn('public.lease_portal(text,text,jsonb)'::regprocedure,
  E'p_action NOT IN (''dashboard'', ''check'')', E'p_action NOT IN (''dashboard'', ''calendar'', ''check'')');
SELECT pg_temp.patch_fn('public.lease_portal(text,text,jsonb)'::regprocedure,
  E'  IF p_action IN (''check'', ''submit'') THEN',
  E'  IF p_action = ''calendar'' THEN
    DECLARE v_from date; v_to date;
    BEGIN
      v_from := (p_input->>''from'')::date;
      v_to := (p_input->>''to'')::date;
      IF v_from IS NULL OR v_to IS NULL OR v_to < v_from OR v_to > v_from + 45
         OR v_from < v_today - 400 OR v_to > v_today + 800 THEN
        RETURN jsonb_build_object(''ok'', false, ''state'', ''bad_request'');
      END IF;
      RETURN jsonb_build_object(''ok'', true, ''state'', ''calendar'', ''from'', v_from, ''to'', v_to,
                                ''today'', v_today, ''entries'', public._lease_calendar(v_t.id, v_from, v_to));
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RETURN jsonb_build_object(''ok'', false, ''state'', ''bad_request'');
    END;
  END IF;

  IF p_action IN (''check'', ''submit'') THEN');
