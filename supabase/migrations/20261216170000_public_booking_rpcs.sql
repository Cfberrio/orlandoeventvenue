-- S-10 / OEV Ops phase 6, step 1 of 3 (ClickUp 1dfqjx6wk8w).
-- The public site read and wrote public.bookings directly with the anon key,
-- so the whole table (names, emails, phones, amounts) was readable by anyone.
-- These three functions give the booking flow only what it needs.
-- Additive: safe to apply before the front that uses them is published.

-- 1. Busy times for the /book calendar: dates and hours, nothing else.
CREATE OR REPLACE FUNCTION public.get_public_booked_slots(p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS TABLE (event_date date, booking_type text, start_time time, end_time time)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT b.event_date, b.booking_type::text, b.start_time, b.end_time
  FROM public.bookings b
  WHERE b.payment_status::text IN ('deposit_paid', 'fully_paid', 'invoiced')
    AND b.status::text <> 'cancelled'
    AND b.event_date >= GREATEST(COALESCE(p_from, '-infinity'::date), (now() AT TIME ZONE 'America/New_York')::date)
    AND (p_to IS NULL OR b.event_date <= p_to)
  ORDER BY b.event_date, b.start_time;
$function$;

-- 2. Create the guest's pending booking, or refresh the one they already
--    started for the same email and date.
--    Only the columns in v_allowed are taken from the browser. Status, payment,
--    origin, policy and reservation number are always set here. The amounts are
--    stored as sent, as before: create-checkout re-prices the row and refuses
--    to charge when they do not match.
CREATE OR REPLACE FUNCTION public.create_public_booking(p_booking jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_allowed constant text[] := ARRAY[
    'booking_type', 'event_date', 'start_time', 'end_time', 'number_of_guests',
    'event_type', 'event_type_other', 'client_notes',
    'package', 'package_start_time', 'package_end_time',
    'setup_breakdown', 'tablecloths', 'tablecloth_quantity', 'tablecloth_color',
    'base_rental', 'cleaning_fee', 'package_cost', 'optional_services',
    'discount_amount', 'discount_code', 'taxes_fees',
    'total_amount', 'deposit_amount', 'balance_amount',
    'full_name', 'email', 'phone', 'company', 'agree_to_rules',
    'beer_wine_service', 'bar_package', 'bar_guest_count',
    'alcohol_served', 'bartender_start_time', 'bartender_end_time', 'bartender_cost',
    'bar_setup', 'bar_setup_cost',
    'initials', 'signer_name', 'signature', 'signature_date',
    'license_front_path', 'license_back_path', 'production_survey',
    -- Added by the SMS consent release (20261209190000). Sending them before
    -- those columns exist is an error, see below.
    'sms_transactional_consent', 'sms_marketing_consent', 'sms_consent_version'
  ];
  v_chars constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_cols text;
  v_key text;
  v_email text;
  v_date date;
  v_policy uuid;
  v_id uuid;
  v_number text;
BEGIN
  IF p_booking IS NULL OR jsonb_typeof(p_booking) <> 'object' THEN
    RAISE EXCEPTION 'Booking details are missing' USING ERRCODE = '22023';
  END IF;
  IF length(p_booking::text) > 2000000 THEN
    RAISE EXCEPTION 'Booking details are too large' USING ERRCODE = '22023';
  END IF;

  FOREACH v_key IN ARRAY ARRAY['event_date', 'booking_type', 'event_type', 'full_name', 'email', 'phone', 'signature', 'initials', 'signer_name'] LOOP
    IF NULLIF(btrim(p_booking ->> v_key), '') IS NULL THEN
      RAISE EXCEPTION '% is required', replace(v_key, '_', ' ') USING ERRCODE = '22023';
    END IF;
  END LOOP;

  v_email := p_booking ->> 'email';
  v_date := (p_booking ->> 'event_date')::date;
  IF v_date < (now() AT TIME ZONE 'America/New_York')::date THEN
    RAISE EXCEPTION 'This date has already passed. Please select a different date.' USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_policy FROM public.booking_policies WHERE policy_name = 'WEBSITE_FULL_FLOW';
  IF v_policy IS NULL THEN
    RAISE EXCEPTION 'Failed to fetch booking policy';
  END IF;

  SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols
  FROM pg_attribute a
  WHERE a.attrelid = 'public.bookings'::regclass
    AND a.attnum > 0 AND NOT a.attisdropped
    AND a.attname::text = ANY (v_allowed)
    AND p_booking ? a.attname::text;

  -- Never drop an accepted answer in silence (SMS consent above all): if the
  -- site sends a field this table does not have yet, a migration is missing.
  SELECT k INTO v_key
  FROM unnest(v_allowed) AS k
  WHERE p_booking ? k
    AND NOT EXISTS (
      SELECT 1 FROM pg_attribute a
      WHERE a.attrelid = 'public.bookings'::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attname::text = k
    )
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Booking field % is not available yet', v_key USING ERRCODE = '42703';
  END IF;

  -- A double click must not create two bookings.
  PERFORM pg_advisory_xact_lock(hashtext('oev_public_booking:' || lower(btrim(v_email)) || ':' || v_date::text));

  SELECT b.id, b.reservation_number INTO v_id, v_number
  FROM public.bookings b
  WHERE lower(btrim(b.email)) = lower(btrim(v_email))
    AND b.event_date = v_date
    AND b.booking_origin::text = 'website'
    AND b.payment_status::text = 'pending'
    AND b.lifecycle_status = 'pending'
    AND b.status::text = 'pending_review'
    -- Same 2-day limit the old table policy had. An older one is left alone
    -- and the guest gets a new booking.
    AND b.created_at > now() - interval '2 days'
  ORDER BY b.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_id IS NOT NULL THEN
    EXECUTE format(
      'UPDATE public.bookings t SET (%1$s) = (SELECT %1$s FROM jsonb_populate_record(NULL::public.bookings, $1)), policy_id = $2 WHERE t.id = $3',
      v_cols)
    USING p_booking, v_policy, v_id;
    RETURN jsonb_build_object('id', v_id, 'reservation_number', v_number, 'reused', true);
  END IF;

  LOOP
    SELECT 'OEV-' || string_agg(substr(v_chars, 1 + floor(random() * length(v_chars))::int, 1), '')
      INTO v_number FROM generate_series(1, 6);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.bookings WHERE reservation_number = v_number);
  END LOOP;

  EXECUTE format(
    'INSERT INTO public.bookings (%1$s, policy_id, reservation_number, status, payment_status, lifecycle_status, lead_source, booking_origin)
     SELECT %1$s, $2, $3, ''pending_review'', ''pending'', ''pending'', ''direct_site'', ''website''
     FROM jsonb_populate_record(NULL::public.bookings, $1)
     RETURNING id', v_cols)
  INTO v_id
  USING p_booking, v_policy, v_number;

  RETURN jsonb_build_object('id', v_id, 'reservation_number', v_number, 'reused', false);
END;
$function$;

-- 3. The page guests land on after Stripe. The booking id in the URL is the
--    key; one booking at a time, only what the page prints. The Stripe session
--    comes back only when the caller already has it, so it cannot be learned.
CREATE OR REPLACE FUNCTION public.get_booking_confirmation(p_booking_id uuid, p_session_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'id', b.id,
    'reservation_number', b.reservation_number,
    'event_date', b.event_date,
    'start_time', b.start_time,
    'end_time', b.end_time,
    'booking_type', b.booking_type,
    'number_of_guests', b.number_of_guests,
    'event_type', b.event_type,
    'event_type_other', b.event_type_other,
    'deposit_amount', b.deposit_amount,
    'balance_amount', b.balance_amount,
    'total_amount', b.total_amount,
    'email', b.email,
    'payment_status', b.payment_status,
    'balance_total_charged', b.balance_total_charged,
    'deposit_total_charged', b.deposit_total_charged,
    'deposit_paid_at', b.deposit_paid_at,
    'stripe_session_id', CASE WHEN b.stripe_session_id = p_session_id THEN b.stripe_session_id END
  )
  FROM public.bookings b
  WHERE b.id = p_booking_id;
$function$;

REVOKE ALL ON FUNCTION public.get_public_booked_slots(date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_public_booking(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_booking_confirmation(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_booked_slots(date, date) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_public_booking(jsonb) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_booking_confirmation(uuid, text) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
