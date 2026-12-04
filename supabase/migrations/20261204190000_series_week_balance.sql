-- One remaining balance for a multi-day series (ClickUp 1dfqjx6wgtn, Luis 2026-12-04).
--
-- A week rental is N bookings sharing series_id, each with its own 50/50
-- split. The office wants ONE remaining balance for the week and one button
-- that sends it. Instead of teaching create-balance-payment-link and the
-- stripe-webhook balance branch about series (per-booking emails, GHL sync,
-- 24h Checkout links), the week balance is a standalone invoice:
--
--   admin_create_series_balance_invoice(booking)  builds the invoice row from
--     the database (sum of the open day balances, one line per day), tagged
--     with series_id. The admin UI then calls create-invoice, which emails it
--     with the permanent /pay/INV-xxxx link (card or ACH).
--   invoices_series_balance_paid trigger  when that invoice turns paid (Stripe
--     webhook or offline mark-paid in manage-invoice), every open day of the
--     series is marked fully_paid, fee split in proportion to each balance.
--
-- The trigger never raises: an error there would roll back the webhook's
-- paid update and lose the payment record. Problems are written to
-- booking_events and surface as a WARNING.

ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS series_id uuid;
CREATE INDEX IF NOT EXISTS invoices_series_idx ON public.invoices (series_id) WHERE series_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Build (or return the open) week-balance invoice for a booking's series.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_create_series_balance_invoice(p_booking_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_series uuid;
  v_existing public.invoices%ROWTYPE;
  v_first public.bookings%ROWTYPE;
  v_last date;
  v_total numeric := 0;
  v_days int := 0;
  v_items jsonb := '[]'::jsonb;
  v_unpaid_first int;
  v_open_links int;
  v_inv public.invoices%ROWTYPE;
  r record;
BEGIN
  PERFORM public._assert_admin_or_service();

  SELECT series_id INTO v_series FROM public.bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_series IS NULL THEN
    RAISE EXCEPTION 'this booking is not part of a multi-day series' USING ERRCODE = 'P0001';
  END IF;

  -- Serialize: two clicks must not build two invoices.
  PERFORM 1 FROM public.bookings WHERE series_id = v_series ORDER BY id FOR UPDATE;

  SELECT * INTO v_existing FROM public.invoices
  WHERE series_id = v_series AND payment_status NOT IN ('void', 'paid')
  ORDER BY created_at DESC LIMIT 1;
  -- Already handed to create-invoice: never rebuild it here (its Stripe
  -- session carries the old amount). Sent -> Resend on the Invoices page;
  -- link made but the email failed -> needs_resend.
  IF FOUND AND (v_existing.email_sent_at IS NOT NULL OR v_existing.payment_url IS NOT NULL) THEN
    RETURN jsonb_build_object(
      'invoice_id', v_existing.id,
      'invoice_number', v_existing.invoice_number,
      'amount', v_existing.amount,
      'existing', true,
      'already_sent', v_existing.email_sent_at IS NOT NULL,
      'needs_resend', v_existing.email_sent_at IS NULL
    );
  END IF;

  SELECT count(*) INTO v_unpaid_first FROM public.bookings
  WHERE series_id = v_series
    AND status <> 'cancelled'::booking_status AND lifecycle_status IS DISTINCT FROM 'cancelled'
    AND deposit_paid_at IS NULL;
  IF v_unpaid_first > 0 THEN
    RAISE EXCEPTION '% day(s) of this series still have the first payment unrecorded; record it before sending the remaining balance', v_unpaid_first
      USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO v_open_links FROM public.bookings
  WHERE series_id = v_series AND balance_paid_at IS NULL
    AND balance_link_expires_at IS NOT NULL AND balance_link_expires_at > now();
  IF v_open_links > 0 THEN
    RAISE EXCEPTION 'OPEN_STRIPE_LINK: % day(s) of this series have a live per-day balance link; the guest could pay twice', v_open_links
      USING ERRCODE = 'P0001';
  END IF;

  FOR r IN
    SELECT id, reservation_number, event_date, balance_amount
    FROM public.bookings
    WHERE series_id = v_series
      AND status <> 'cancelled'::booking_status AND lifecycle_status IS DISTINCT FROM 'cancelled'
      AND deposit_paid_at IS NOT NULL AND balance_paid_at IS NULL
      AND COALESCE(balance_amount, 0) > 0
    ORDER BY event_date, start_time
  LOOP
    v_days := v_days + 1;
    v_total := v_total + r.balance_amount;
    v_last := r.event_date;
    v_items := v_items || jsonb_build_object(
      'label', to_char(r.event_date, 'Dy MM/DD/YYYY') || ' (' || r.reservation_number || '): remaining 50%',
      'amount', r.balance_amount
    );
  END LOOP;

  IF v_days = 0 THEN
    RAISE EXCEPTION 'nothing is owed on this series' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_first FROM public.bookings
  WHERE series_id = v_series
    AND status <> 'cancelled'::booking_status AND lifecycle_status IS DISTINCT FROM 'cancelled'
  ORDER BY event_date, start_time LIMIT 1;

  -- Review WARN 1: a per-day balance job firing after the week invoice goes
  -- out would send a second link for the same day.
  UPDATE public.scheduled_jobs j
  SET status = 'cancelled', last_error = 'series_week_balance_invoice', updated_at = now()
  FROM public.bookings b
  WHERE b.id = j.booking_id AND b.series_id = v_series
    AND j.job_type IN ('balance_retry_1', 'balance_retry_2', 'balance_retry_3', 'balance_retry_4',
                       'balance_retry_5', 'create_balance_payment_link')
    AND j.status = 'pending';

  IF v_existing.id IS NOT NULL THEN
    -- Unsent draft (create-invoice never ran or failed before the link):
    -- refresh it to the current open balance so payment matches the trigger.
    UPDATE public.invoices
    SET subtotal = v_total, discount_amount = 0, amount = v_total, line_items = v_items, updated_at = now()
    WHERE id = v_existing.id
    RETURNING * INTO v_inv;
    RETURN jsonb_build_object(
      'invoice_id', v_inv.id, 'invoice_number', v_inv.invoice_number, 'amount', v_total,
      'days', v_days, 'existing', true, 'already_sent', false, 'needs_resend', false
    );
  END IF;

  INSERT INTO public.invoices (
    title, description, subtotal, discount_amount, amount, line_items,
    customer_email, customer_name, created_by, payment_method_mode, series_id
  ) VALUES (
    'Venue Rental ' || to_char(v_first.event_date, 'FMMonth FMDD') || ' - ' || to_char(v_last, 'FMMonth FMDD, YYYY') || ': Remaining Balance',
    v_days || ' day(s), ' || to_char(v_first.event_date, 'MM/DD') || ' to ' || to_char(v_last, 'MM/DD/YYYY')
      || '. Remaining balance for the week (the first 50% is already paid).',
    v_total, 0, v_total, v_items,
    lower(v_first.email), v_first.full_name, auth.uid(), 'choice', v_series
  )
  RETURNING * INTO v_inv;

  INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
  SELECT b.id, 'series_balance_invoice_created', 'admin',
         jsonb_build_object('invoice_id', v_inv.id, 'invoice_number', v_inv.invoice_number,
                            'amount', v_total, 'days', v_days, 'series_id', v_series, 'actor', auth.uid())
  FROM public.bookings b WHERE b.series_id = v_series;

  RETURN jsonb_build_object(
    'invoice_id', v_inv.id,
    'invoice_number', v_inv.invoice_number,
    'amount', v_total,
    'days', v_days,
    'existing', false,
    'already_sent', false,
    'needs_resend', false
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_create_series_balance_invoice(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_series_balance_invoice(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Week-balance invoice paid -> every open day of the series fully_paid.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.invoices_series_balance_paid()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_open numeric;
  v_fee numeric;
  v_fee_left numeric;
  v_paid_at timestamptz := COALESCE(NEW.paid_at, now());
  v_n int;
  v_i int := 0;
  v_share numeric;
  r record;
BEGIN
  BEGIN
    SELECT COALESCE(sum(balance_amount), 0), count(*) INTO v_open, v_n
    FROM public.bookings
    WHERE series_id = NEW.series_id
      AND status <> 'cancelled'::booking_status AND lifecycle_status IS DISTINCT FROM 'cancelled'
      AND deposit_paid_at IS NOT NULL AND balance_paid_at IS NULL
      AND COALESCE(balance_amount, 0) > 0;

    IF v_n = 0 OR abs(v_open - NEW.amount) > 0.01 THEN
      INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
      SELECT b.id, 'series_balance_mismatch', 'invoice',
             jsonb_build_object('invoice_id', NEW.id, 'invoice_number', NEW.invoice_number,
                                'invoice_amount', NEW.amount, 'open_balance', v_open, 'open_days', v_n,
                                'action', 'Days NOT marked paid. Check the series and record the payment by hand.')
      FROM public.bookings b WHERE b.series_id = NEW.series_id;
      RAISE WARNING 'series balance invoice % paid but open balance is % over % day(s); days not marked', NEW.invoice_number, v_open, v_n;
      RETURN NEW;
    END IF;

    v_fee := GREATEST(COALESCE(NEW.total_charged, NEW.amount) - NEW.amount, 0);
    v_fee_left := v_fee;

    FOR r IN
      SELECT id, balance_amount FROM public.bookings
      WHERE series_id = NEW.series_id
        AND status <> 'cancelled'::booking_status AND lifecycle_status IS DISTINCT FROM 'cancelled'
        AND deposit_paid_at IS NOT NULL AND balance_paid_at IS NULL
        AND COALESCE(balance_amount, 0) > 0
      ORDER BY event_date, start_time
      FOR UPDATE
    LOOP
      v_i := v_i + 1;
      -- Last day takes the rounding remainder so the fees add up exactly.
      v_share := CASE WHEN v_i = v_n THEN v_fee_left
                      ELSE round(v_fee * r.balance_amount / NULLIF(v_open, 0), 2) END;
      v_fee_left := v_fee_left - v_share;

      UPDATE public.bookings
      SET balance_paid_at = v_paid_at,
          balance_fee = v_share,
          balance_total_charged = r.balance_amount + v_share,
          payment_status = 'fully_paid',
          updated_at = now()
      WHERE id = r.id;

      UPDATE public.scheduled_jobs
      SET status = 'cancelled', last_error = 'series_balance_invoice_paid', updated_at = now()
      WHERE booking_id = r.id
        AND job_type IN ('balance_retry_1', 'balance_retry_2', 'balance_retry_3', 'balance_retry_4',
                         'balance_retry_5', 'create_balance_payment_link')
        AND status = 'pending';

      INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
      VALUES (r.id, 'balance_paid', 'invoice',
              jsonb_build_object('invoice_id', NEW.id, 'invoice_number', NEW.invoice_number,
                                 'amount', r.balance_amount, 'fee', v_share, 'paid_via', NEW.paid_via,
                                 'series_id', NEW.series_id));

      PERFORM public.populate_booking_revenue_items(r.id, false);
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    BEGIN
      INSERT INTO public.booking_events (booking_id, event_type, channel, metadata)
      SELECT b.id, 'series_balance_mark_failed', 'invoice',
             jsonb_build_object('invoice_id', NEW.id, 'invoice_number', NEW.invoice_number,
                                'error', SQLERRM, 'action', 'Invoice is paid; record the days by hand.')
      FROM public.bookings b WHERE b.series_id = NEW.series_id;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    RAISE WARNING 'series balance mark failed for %: %', NEW.invoice_number, SQLERRM;
  END;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.invoices_series_balance_paid() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS invoices_series_balance_paid ON public.invoices;
CREATE TRIGGER invoices_series_balance_paid
AFTER UPDATE OF payment_status ON public.invoices
FOR EACH ROW
WHEN (NEW.series_id IS NOT NULL AND NEW.payment_status = 'paid' AND OLD.payment_status IS DISTINCT FROM 'paid')
EXECUTE FUNCTION public.invoices_series_balance_paid();
