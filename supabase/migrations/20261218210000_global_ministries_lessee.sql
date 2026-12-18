-- Global Ministries as a recurring user on the Leases page (ClickUp 1dfqjx70y51, Luis 2026-12-18).
--
-- Global Ministries, Inc owns the venue. No formal lease: Luis wants it treated like any
-- other regular user, so it gets a lessee record, contacts and weekly blocks, and can use the
-- general request link (lease_request lists every tenant whose status is not 'former').
--
-- Weekly hours (America/New_York wall clock, same as every other block):
--   Wednesdays 8:00 AM-5:00 PM  (D&R starts at 5:00 PM, back to back)
--   Sundays   12:00 PM-6:00 PM  (FCG has 7:00 AM-12:00 PM, back to back)
--   Fridays: pending, added only once Luis / Hiaser Mendoza confirm the dates.
--
-- Horizon: through 2027-12-31. An open item reminds to extend before then.
-- Skipped on purpose: Wed 2027-03-10, Daniel Wicker OEV-24TDJQ already holds the full day
-- (deposit paid). Luis decides that date; an open item records it.
--
-- Data only, no schema change. Safe to run twice: the tenant is matched by legal name and
-- every child row is inserted only when missing.

DO $$
DECLARE
  v_tenant uuid;
  v_day date;
  v_inserted integer := 0;
BEGIN
  SELECT id INTO v_tenant FROM public.lease_tenants WHERE legal_name = 'GLOBAL MINISTRIES, INC';
  IF v_tenant IS NULL THEN
    INSERT INTO public.lease_tenants (legal_name, dba, entity_number, address, status, allows_socials, notes)
    VALUES (
      'GLOBAL MINISTRIES, INC',
      'Global Ministries',
      'FL N16000000785',
      '3847 E Colonial Dr, Orlando, FL 32803',
      'active',
      false,
      'Venue owner (d/b/a Orlando Event Venue). No formal lease: treated as a regular user for operations (Luis 12/18). '
        || 'Wednesdays 8 AM-5 PM and Sundays 12-6 PM every week; some Fridays, dates from Hiaser Mendoza. '
        || 'Requests go through the general request link. Door code OEV-RGLB01. ClickUp 1dfqjx70y51.'
    )
    RETURNING id INTO v_tenant;
  END IF;

  INSERT INTO public.lease_contacts (tenant_id, name, role, email, phone, receives_invoices, notes)
  SELECT v_tenant, c.name, c.role, c.email, c.phone, false, c.notes
    FROM (VALUES
      ('Global Ministries office', 'Organization email', 'orlandoglobalministries@gmail.com', NULL,
       'Gets the request decision emails. Address to be confirmed by Luis.'),
      ('Eric Garcia', 'Vice President, Global Ministries, Inc', NULL, '+1 787-460-4262',
       'Signs OEV licenses for Global Ministries. No email on file yet.'),
      ('Juan Rojas', 'Global Ministries', NULL, '+1 407-770-8364',
       'No email on file yet.'),
      ('Hiaser Mendoza', 'Friday reservations', NULL, NULL,
       'Runs the Friday reservations. Phone and email pending from Luis.')
    ) AS c(name, role, email, phone, notes)
   WHERE NOT EXISTS (SELECT 1 FROM public.lease_contacts x WHERE x.tenant_id = v_tenant AND x.name = c.name);

  INSERT INTO public.lease_open_items (tenant_id, title, due_date, owner, status, notes)
  SELECT v_tenant, i.title, i.due_date, i.owner, 'open', i.notes
    FROM (VALUES
      ('Get Hiaser Mendoza''s phone/email and his Friday dates, then block them', DATE '2026-12-23', 'Cris',
       'Luis shares the contact; Cris reaches out. Add Friday blocks here, on Google and on Peerspace.'),
      ('Confirm the Global Ministries email for alerts', DATE '2026-12-23', 'Luis',
       'Set to orlandoglobalministries@gmail.com. Change the contact if Luis means another address.'),
      ('Decide Wed Mar 10, 2027: Daniel Wicker OEV-24TDJQ has the full day', DATE '2027-02-24', 'Luis',
       'Global''s Wednesday 8-5 block was not added that day.'),
      ('Extend Global Ministries weekly blocks past Dec 31, 2027', DATE '2027-11-30', 'Cris',
       'DB blocks run through 2027-12-31; the Google series has no end date.')
    ) AS i(title, due_date, owner, notes)
   WHERE NOT EXISTS (SELECT 1 FROM public.lease_open_items x WHERE x.tenant_id = v_tenant AND x.title = i.title);

  -- Wednesdays 8:00-17:00
  FOR v_day IN SELECT generate_series(DATE '2026-12-23', DATE '2027-12-29', interval '7 days')::date LOOP
    CONTINUE WHEN v_day = DATE '2027-03-10';
    IF NOT EXISTS (SELECT 1 FROM public.availability_blocks
                    WHERE lease_tenant_id = v_tenant AND start_date = v_day AND start_time = '08:00') THEN
      INSERT INTO public.availability_blocks (source, block_type, start_date, end_date, start_time, end_time, notes, lease_tenant_id)
      VALUES ('internal_admin', 'hourly', v_day, v_day, '08:00', '17:00',
              'Lease: Global Ministries (Wednesdays 8 AM-5 PM, owner use, ClickUp 1dfqjx70y51)', v_tenant);
      v_inserted := v_inserted + 1;
    END IF;
  END LOOP;

  -- Sundays 12:00-18:00
  FOR v_day IN SELECT generate_series(DATE '2026-12-20', DATE '2027-12-26', interval '7 days')::date LOOP
    IF NOT EXISTS (SELECT 1 FROM public.availability_blocks
                    WHERE lease_tenant_id = v_tenant AND start_date = v_day AND start_time = '12:00') THEN
      INSERT INTO public.availability_blocks (source, block_type, start_date, end_date, start_time, end_time, notes, lease_tenant_id)
      VALUES ('internal_admin', 'hourly', v_day, v_day, '12:00', '18:00',
              'Lease: Global Ministries (Sundays 12-6 PM, owner use, ClickUp 1dfqjx70y51)', v_tenant);
      v_inserted := v_inserted + 1;
    END IF;
  END LOOP;

  RAISE NOTICE 'Global Ministries tenant %, % new blocks', v_tenant, v_inserted;
END;
$$;
