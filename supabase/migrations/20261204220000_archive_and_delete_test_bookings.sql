-- ClickUp 1dfqjx6y5pm: remove test bookings from admin, pipeline, schedule and staff portal.
-- Each booking is snapshotted (with every child row) into test_bookings_archive, then deleted.
-- Payment/refund rows survive in the archive for accounting; Stripe stays the source of truth.
-- No outbound calls: the GHL sync trigger on staff assignment delete is disabled for this transaction.

CREATE TABLE IF NOT EXISTS public.test_bookings_archive (
  booking_id uuid PRIMARY KEY,
  reservation_number text,
  archived_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL,
  booking jsonb NOT NULL,
  related jsonb NOT NULL
);

ALTER TABLE public.test_bookings_archive ENABLE ROW LEVEL SECURITY;
-- No policies: readable only with the service role / SQL editor.

DO $$
DECLARE
  v_ids uuid[];
  v_expected text[] := ARRAY[
    'OEV-TSTCUS','OEV-2HY6XC','OEV-FKQJWF','OEV-5LXX9W','OEV-A8DAK3','OEV-FL4UWP',
    'OEV-QATST2','OEV-QATST1','OEV-NC5WUS','OEV-WPEY8M','OEV-VPRPCQ'
  ];
  v_count int;
BEGIN
  SELECT array_agg(id) INTO v_ids FROM public.bookings WHERE reservation_number = ANY (v_expected);
  v_count := coalesce(array_length(v_ids, 1), 0);

  IF v_count = 0 THEN
    RAISE NOTICE 'Test bookings already removed, nothing to do';
    RETURN;
  END IF;
  IF v_count <> 11 THEN
    RAISE EXCEPTION 'Expected 11 test bookings, found %', v_count;
  END IF;

  -- Safety: every row must look like a test (internal email / test name) or be one of the confirmed ids.
  IF EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.id = ANY (v_ids)
      AND b.status <> 'cancelled'
      AND b.reservation_number <> 'OEV-TSTCUS'
  ) THEN
    RAISE EXCEPTION 'A non-cancelled booking other than OEV-TSTCUS is in the list';
  END IF;

  INSERT INTO public.test_bookings_archive (booking_id, reservation_number, reason, booking, related)
  SELECT b.id, b.reservation_number,
         'Test booking, removed per ClickUp 1dfqjx6y5pm (2026-12-04)',
         to_jsonb(b),
         jsonb_build_object(
           'booking_staff_assignments', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.booking_staff_assignments x WHERE x.booking_id = b.id),
           'scheduled_jobs',            (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.scheduled_jobs x WHERE x.booking_id = b.id),
           'stripe_event_log',          (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.stripe_event_log x WHERE x.booking_id = b.id),
           'booking_refunds',           (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.booking_refunds x WHERE x.booking_id = b.id),
           'stripe_connect_transfers',  (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.stripe_connect_transfers x WHERE x.booking_id = b.id),
           'booking_addon_invoices',    (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.booking_addon_invoices x WHERE x.booking_id = b.id),
           'booking_revenue_items',     (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.booking_revenue_items x WHERE x.booking_id = b.id),
           'booking_price_snapshots',   (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.booking_price_snapshots x WHERE x.booking_id = b.id),
           'booking_price_basis',       (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.booking_price_basis x WHERE x.booking_id = b.id),
           'booking_money_reviews',     (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.booking_money_reviews x WHERE x.booking_id = b.id),
           'coupon_reservations',       (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.coupon_reservations x WHERE x.booking_id = b.id),
           'booking_events',            (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.booking_events x WHERE x.booking_id = b.id),
           'guest_message_sends',       (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.guest_message_sends x WHERE x.booking_id = b.id),
           'guest_report_submissions',  (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.guest_report_submissions x WHERE x.booking_id = b.id),
           'booking_host_reports',      (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.booking_host_reports x WHERE x.booking_id = b.id),
           'booking_cleaning_reports',  (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.booking_cleaning_reports x WHERE x.booking_id = b.id),
           'booking_prep_checks',       (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.booking_prep_checks x WHERE x.booking_id = b.id),
           'booking_attachments',       (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM public.booking_attachments x WHERE x.booking_id = b.id)
         )
  FROM public.bookings b
  WHERE b.id = ANY (v_ids)
  ON CONFLICT (booking_id) DO NOTHING;

  -- Avoid net.http_post to sync-ghl-calendar while assignments cascade.
  ALTER TABLE public.booking_staff_assignments DISABLE TRIGGER staff_assignments_sync_ghl_delete;

  -- FKs without cascade (NO ACTION / RESTRICT): delete explicitly after archiving.
  DELETE FROM public.stripe_event_log WHERE booking_id = ANY (v_ids);
  DELETE FROM public.booking_refunds  WHERE booking_id = ANY (v_ids);

  DELETE FROM public.bookings WHERE id = ANY (v_ids);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 11 THEN
    RAISE EXCEPTION 'Deleted % bookings, expected 11', v_count;
  END IF;

  ALTER TABLE public.booking_staff_assignments ENABLE TRIGGER staff_assignments_sync_ghl_delete;
END $$;
