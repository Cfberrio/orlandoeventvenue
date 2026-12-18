-- D&R lease terms on the Leases page (ClickUp 1dfqjx70rt4, Luis 12/18):
--   1. Friday/Saturday socials carry a flat cleaning fee (D&R: $100, Section 9.3).
--      Approving one adds the fee as an unbilled extra charge; declining or
--      cancelling removes it while it is still unbilled.
--   2. Extra hours: the first N hours each month are free (D&R: 5, Section 7.1),
--      the rest is billed at the hourly rate per hour or portion of an hour
--      (Section 7.2/7.3). add_lease_extra_hours splits a session into the free
--      part (waived, $0) and the billed part, so nobody counts by hand.
--   3. An unpaid lease invoice can be paid from the security deposit
--      (Section 6.5/7.5): the invoice is marked paid "deposit", the deposit
--      held goes down, and an open item asks the tenant to top it back up
--      within 10 days. Called only by manage-invoice after it closed any
--      Stripe checkout, so the old link cannot be paid twice.
--   4. Revenue reports skip invoices paid from the deposit: that money was
--      already counted when the deposit was paid.

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.leases
  ADD COLUMN IF NOT EXISTS weekend_social_fee numeric(10,2);
ALTER TABLE public.leases DROP CONSTRAINT IF EXISTS leases_weekend_social_fee_check;
ALTER TABLE public.leases ADD CONSTRAINT leases_weekend_social_fee_check
  CHECK (weekend_social_fee IS NULL OR weekend_social_fee >= 0);

ALTER TABLE public.lease_charges
  ADD COLUMN IF NOT EXISTS social_request_id uuid REFERENCES public.lease_social_requests(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS allowance boolean NOT NULL DEFAULT false,
  -- The free and billed rows of one extra-hours entry share it, so they are
  -- deleted together and the free hours are never handed out twice.
  ADD COLUMN IF NOT EXISTS session_id uuid;
CREATE INDEX IF NOT EXISTS lease_charges_session_idx ON public.lease_charges (session_id) WHERE session_id IS NOT NULL;
-- One weekend fee per social, ever.
CREATE UNIQUE INDEX IF NOT EXISTS lease_charges_one_fee_per_social
  ON public.lease_charges (social_request_id) WHERE social_request_id IS NOT NULL;
-- Free-hour rows are always waived and $0, so they never reach an invoice.
ALTER TABLE public.lease_charges DROP CONSTRAINT IF EXISTS lease_charges_allowance_check;
ALTER TABLE public.lease_charges ADD CONSTRAINT lease_charges_allowance_check
  CHECK (NOT allowance OR (charge_type = 'extra_hours' AND status = 'waived' AND unit_amount = 0));

ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_paid_offline_method_check;
ALTER TABLE public.invoices ADD CONSTRAINT invoices_paid_offline_method_check
  CHECK (paid_offline_method IS NULL OR paid_offline_method IN
         ('cash', 'zelle', 'check', 'card_in_person', 'bank_transfer', 'other', 'deposit'));

-- ---------------------------------------------------------------------------
-- 2. The lease in force for a tenant on a day (same rule as currentLease() in
--    src/lib/leases.ts: not ended, term covers the day; else the next one).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._lease_for_day(p_tenant uuid, p_day date)
RETURNS public.leases
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT l.*
  FROM public.leases l
  WHERE l.tenant_id = p_tenant AND l.status <> 'ended'
  ORDER BY
    ((l.term_start IS NULL OR l.term_start <= p_day) AND (l.term_end IS NULL OR l.term_end >= p_day)) DESC,
    COALESCE(l.term_start > p_day, false) DESC,
    l.term_start ASC NULLS LAST
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._lease_for_day(uuid, date) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Social decisions add / remove the weekend cleaning fee
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.decide_lease_social_request(p_id uuid, p_decision text, p_note text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_r public.lease_social_requests%ROWTYPE;
  v_reason text;
  v_label constant text := 'Social APPROVED: D&R / lease tenant';
  v_lease public.leases%ROWTYPE;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can decide a social request';
  END IF;
  IF p_decision NOT IN ('approved', 'declined', 'cancelled') THEN
    RAISE EXCEPTION 'Unknown decision %', p_decision;
  END IF;
  SELECT * INTO v_r FROM public.lease_social_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Social request not found'; END IF;

  IF p_decision IN ('approved', 'declined') AND v_r.status <> 'pending' THEN
    RAISE EXCEPTION 'Only a pending request can be %, this one is %', p_decision, v_r.status;
  END IF;
  IF p_decision = 'cancelled' AND v_r.status <> 'approved' THEN
    RAISE EXCEPTION 'Only an approved social can be cancelled, this one is %', v_r.status;
  END IF;

  IF p_decision = 'approved' THEN
    -- Same day locks as before, plus the calendar check: the hours were never held.
    -- Known gap: website checkout does not take this lock, so a booking that commits
    -- in the same milliseconds could still pass. Accepted: approval is a manual click.
    PERFORM pg_advisory_xact_lock(hashtext('lease_social:' || v_r.event_date::text));
    PERFORM pg_advisory_xact_lock(hashtext('lease_social:' || (v_r.event_date + 1)::text));
    v_reason := public._lease_social_day_conflict(v_r.tenant_id, v_r.event_date, v_r.start_time,
                  CASE WHEN v_r.ends_next_day THEN NULL ELSE v_r.end_time END, v_r.id);
    IF v_reason IS NULL AND v_r.ends_next_day AND v_r.end_time > '00:00'::time THEN
      v_reason := public._lease_social_day_conflict(v_r.tenant_id, v_r.event_date + 1, '00:00'::time, v_r.end_time, v_r.id);
    END IF;
    IF v_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot approve: %', v_reason;
    END IF;

    DELETE FROM public.availability_blocks WHERE lease_social_request_id = v_r.id;
    -- availability_blocks is readable by the public site: no event name here.
    INSERT INTO public.availability_blocks (source, block_type, start_date, end_date, start_time, end_time, notes,
                                            lease_tenant_id, lease_social_request_id)
    VALUES ('system', 'hourly', v_r.event_date, v_r.event_date, v_r.start_time,
            CASE WHEN v_r.ends_next_day THEN '23:59'::time ELSE v_r.end_time END, v_label, v_r.tenant_id, v_r.id);
    IF v_r.ends_next_day AND v_r.end_time > '00:00'::time THEN
      INSERT INTO public.availability_blocks (source, block_type, start_date, end_date, start_time, end_time, notes,
                                              lease_tenant_id, lease_social_request_id)
      VALUES ('system', 'hourly', v_r.event_date + 1, v_r.event_date + 1, '00:00'::time, v_r.end_time,
              v_label, v_r.tenant_id, v_r.id);
    END IF;

    -- Friday (5) or Saturday (6) social: the lease's flat cleaning fee, unbilled.
    IF extract(isodow FROM v_r.event_date) IN (5, 6) THEN
      v_lease := public._lease_for_day(v_r.tenant_id, v_r.event_date);
      IF v_lease.id IS NOT NULL AND COALESCE(v_lease.weekend_social_fee, 0) > 0 THEN
        INSERT INTO public.lease_charges (tenant_id, lease_id, charge_date, charge_type, description,
                                          quantity, unit_amount, social_request_id, notes)
        VALUES (v_r.tenant_id, v_lease.id, v_r.event_date, 'cleaning',
                left(format('%s social cleaning fee, %s: %s',
                            to_char(v_r.event_date, 'FMDay'), to_char(v_r.event_date, 'Mon FMDD, YYYY'),
                            v_r.event_name), 300),
                1, v_lease.weekend_social_fee, v_r.id, 'Added when the social was approved. Due before the event.')
        ON CONFLICT (social_request_id) WHERE social_request_id IS NOT NULL DO NOTHING;
      END IF;
    END IF;
  ELSE
    DELETE FROM public.availability_blocks WHERE lease_social_request_id = v_r.id;
    -- The fee goes with the social, unless it is already on an invoice: then
    -- the office voids or credits that invoice by hand.
    DELETE FROM public.lease_charges WHERE social_request_id = v_r.id AND status <> 'invoiced';
  END IF;

  UPDATE public.lease_social_requests
     SET status = p_decision, decided_at = now(), decided_by = auth.uid(),
         decision_note = NULLIF(left(btrim(COALESCE(p_note, '')), 500), ''),
         decision_email_sent_at = NULL
   WHERE id = v_r.id;
  RETURN p_decision;
END;
$$;
REVOKE ALL ON FUNCTION public.decide_lease_social_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_lease_social_request(uuid, text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Extra hours with the monthly free allowance
-- ---------------------------------------------------------------------------
-- p_hours in quarter hours (0.25 steps). Free hours are counted per calendar
-- month of p_date; billed hours round up to the whole hour (per hour or
-- portion). Returns {free_hours, billed_hours, rate, free_left}.
CREATE OR REPLACE FUNCTION public.add_lease_extra_hours(
  p_tenant uuid,
  p_date date,
  p_hours numeric,
  p_description text,
  p_approved boolean,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_lease public.leases%ROWTYPE;
  v_month date := date_trunc('month', p_date)::date;
  v_used numeric;
  v_free numeric := 0;
  v_billed numeric;
  v_rate numeric;
  v_desc text := left(btrim(COALESCE(p_description, '')), 300);
  v_notes text := NULLIF(left(btrim(COALESCE(p_notes, '')), 1000), '');
  v_session uuid := gen_random_uuid();
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only an admin can add extra hours';
  END IF;
  IF p_tenant IS NULL OR p_date IS NULL OR p_approved IS NULL THEN
    RAISE EXCEPTION 'Tenant, date and approved are required';
  END IF;
  IF p_hours IS NULL OR p_hours <= 0 OR p_hours > 24 OR (p_hours * 4) <> trunc(p_hours * 4) THEN
    RAISE EXCEPTION 'Hours must be more than 0, at most 24, in quarter hours (0.25, 0.5, 0.75...)';
  END IF;
  IF v_desc = '' THEN RAISE EXCEPTION 'Describe the extra time (date and hours)'; END IF;

  v_lease := public._lease_for_day(p_tenant, p_date);
  IF v_lease.id IS NULL THEN RAISE EXCEPTION 'This tenant has no lease for %', p_date; END IF;
  v_rate := CASE WHEN p_approved THEN v_lease.extra_hour_rate
                 ELSE COALESCE(v_lease.extra_hour_rate_unapproved, v_lease.extra_hour_rate) END;

  -- One writer per tenant and month, so two clicks cannot both use the same free hours.
  PERFORM pg_advisory_xact_lock(hashtext('lease_extra_hours:' || p_tenant::text || ':' || v_month::text));

  SELECT COALESCE(sum(quantity), 0) INTO v_used
  FROM public.lease_charges
  WHERE tenant_id = p_tenant AND allowance
    AND charge_date >= v_month AND charge_date < (v_month + interval '1 month')::date;

  v_free := LEAST(p_hours, GREATEST(COALESCE(v_lease.included_extra_hours, 0) - v_used, 0));
  v_billed := ceil(p_hours - v_free);

  IF v_billed > 0 AND v_rate IS NULL THEN
    RAISE EXCEPTION 'Set the extra hour rate on the lease first';
  END IF;

  IF v_free > 0 THEN
    INSERT INTO public.lease_charges (tenant_id, lease_id, charge_date, charge_type, description,
                                      quantity, unit_amount, status, allowance, session_id, notes)
    VALUES (p_tenant, v_lease.id, p_date, 'extra_hours', v_desc, v_free, 0, 'waived', true, v_session,
            concat_ws(' · ', format('Free monthly hours (%s of %s used in %s)',
                                    trim(to_char(v_used + v_free, 'FM990.99')),
                                    trim(to_char(COALESCE(v_lease.included_extra_hours, 0), 'FM990.99')),
                                    to_char(v_month, 'Mon YYYY')), v_notes));
  END IF;
  IF v_billed > 0 THEN
    INSERT INTO public.lease_charges (tenant_id, lease_id, charge_date, charge_type, description,
                                      quantity, unit_amount, session_id, notes)
    VALUES (p_tenant, v_lease.id, p_date, 'extra_hours', v_desc, v_billed, v_rate, v_session,
            concat_ws(' · ',
              CASE WHEN p_approved THEN 'Approved in advance' ELSE 'Not approved in advance' END,
              CASE WHEN v_billed <> p_hours - v_free
                   THEN format('%s h used, billed per hour or portion', trim(to_char(p_hours - v_free, 'FM990.99'))) END,
              v_notes));
  END IF;

  RETURN jsonb_build_object(
    'free_hours', v_free,
    'billed_hours', v_billed,
    'rate', v_rate,
    'free_left', GREATEST(COALESCE(v_lease.included_extra_hours, 0) - v_used - v_free, 0)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.add_lease_extra_hours(uuid, date, numeric, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_lease_extra_hours(uuid, date, numeric, text, boolean, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Pay an unpaid lease invoice from the deposit (service role only)
-- ---------------------------------------------------------------------------
-- p_session: the Checkout session manage-invoice just closed (NULL if none).
-- If /pay swapped in a new one meanwhile, refuse: the admin retries and that
-- one gets closed too, so no payable link survives a deposit payment.
CREATE OR REPLACE FUNCTION public.apply_lease_deposit_to_invoice(p_invoice uuid, p_actor uuid, p_session text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_inv public.invoices%ROWTYPE;
  v_lease public.leases%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'America/New_York')::date;
  v_left numeric;
BEGIN
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF v_inv.lease_tenant_id IS NULL THEN RAISE EXCEPTION 'This invoice is not on a lease'; END IF;
  IF v_inv.paid_at IS NOT NULL OR v_inv.payment_status IN ('paid', 'void', 'processing') OR v_inv.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'This invoice is not open (%)', v_inv.payment_status;
  END IF;
  IF COALESCE(v_inv.recurring_template_only, false) THEN
    RAISE EXCEPTION 'This is a recurring schedule, not a bill';
  END IF;
  IF v_inv.stripe_session_id IS DISTINCT FROM p_session THEN
    RAISE EXCEPTION 'A new pay link was opened meanwhile. Try again.';
  END IF;
  IF v_inv.title ~* 'deposit' OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(v_inv.line_items, '[]'::jsonb)) li
             WHERE li->>'label' ~* 'deposit') THEN
    RAISE EXCEPTION 'A deposit invoice cannot be paid from the deposit';
  END IF;

  SELECT * INTO v_lease FROM public.leases
  WHERE id = (public._lease_for_day(v_inv.lease_tenant_id, v_today)).id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This tenant has no lease'; END IF;
  IF COALESCE(v_lease.deposit_held, 0) < v_inv.amount THEN
    RAISE EXCEPTION 'The deposit held (%) is less than the invoice (%)',
      to_char(COALESCE(v_lease.deposit_held, 0), 'FM$999,990.00'), to_char(v_inv.amount, 'FM$999,990.00');
  END IF;

  UPDATE public.invoices
     SET payment_status = 'paid', paid_at = now(), processing_fee = 0, total_charged = amount,
         payment_url = NULL, paid_offline_method = 'deposit',
         paid_offline_reference = left(format('Security deposit (%s), by %s', v_lease.title, COALESCE(p_actor::text, 'service')), 300)
   WHERE id = v_inv.id AND paid_at IS NULL;

  UPDATE public.leases SET deposit_held = deposit_held - v_inv.amount, updated_at = now()
   WHERE id = v_lease.id
   RETURNING deposit_held INTO v_left;

  INSERT INTO public.lease_open_items (tenant_id, title, due_date, owner, notes)
  VALUES (v_inv.lease_tenant_id,
          format('Top up the deposit: %s taken for %s', to_char(v_inv.amount, 'FM$999,990.00'), v_inv.invoice_number),
          v_today + 10,
          COALESCE((SELECT dba FROM public.lease_tenants WHERE id = v_inv.lease_tenant_id), 'Tenant'),
          format('Paid from the deposit on %s. Deposit held now %s of %s. Send a deposit invoice for the difference.',
                 to_char(v_today, 'Mon FMDD, YYYY'), to_char(v_left, 'FM$999,990.00'),
                 to_char(COALESCE(v_lease.deposit_amount, 0), 'FM$999,990.00')));

  RETURN jsonb_build_object('deposit_held', v_left, 'amount', v_inv.amount, 'actor', p_actor);
END;
$$;
REVOKE ALL ON FUNCTION public.apply_lease_deposit_to_invoice(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_lease_deposit_to_invoice(uuid, uuid, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 6. Revenue ledger: same as 20261201111000 (checked equal to prod 12/18),
--    minus invoices paid from a lease deposit.
-- ---------------------------------------------------------------------------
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
      -- Paid from a lease deposit: that money was counted when the deposit was paid.
      AND inv.paid_offline_method IS DISTINCT FROM 'deposit'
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

