-- =============================================================================
-- Regression scenarios: staffing per booking + assignment pay rates (2026-11-30)
-- Migrations under test: supabase/migrations/20261201112000_staffing_roles_pay_rates.sql
--                       supabase/migrations/20261207150000_staff_rate_is_source_of_truth.sql (S4)
--
-- SAFE TO RUN AGAINST PRODUCTION: the block ALWAYS ends in RAISE EXCEPTION,
-- so every row it creates (test bookings, assignments, pay lines, events,
-- queued pg_net requests, staff rate changes) is rolled back.
-- Expected result: an error whose message starts with "STAFFING_SCENARIOS_PASS".
-- Any message starting with "FAIL" names the scenario that broke.
-- =============================================================================
DO $$
DECLARE
  bk  uuid := gen_random_uuid();   -- website booking under test
  bx  uuid := gen_random_uuid();   -- external booking
  s_prod uuid; s_clean uuid; s_asst uuid;
  a_prod uuid; a_clean uuid; a_asst uuid; a_sa uuid; a_x uuid;
  lc text;
  r jsonb;
  codes text;
  raised boolean;
  n int;
  amt numeric;
  descr text;
  log text := '';
BEGIN
  SELECT id INTO s_prod FROM staff_members WHERE is_active AND payroll_type = 'hourly' ORDER BY full_name LIMIT 1;
  SELECT id INTO s_clean FROM staff_members WHERE is_active AND role = 'Custodial' AND payroll_type = 'per_assignment' ORDER BY full_name LIMIT 1;
  SELECT id INTO s_asst FROM staff_members WHERE is_active AND role = 'Assistant' AND payroll_type = 'per_assignment' ORDER BY full_name LIMIT 1;
  IF s_prod IS NULL OR s_clean IS NULL OR s_asst IS NULL THEN
    RAISE EXCEPTION 'FAIL setup: need an hourly producer, a per-event Custodial and a per-event Assistant';
  END IF;

  INSERT INTO bookings
  SELECT (jsonb_populate_record(NULL::bookings, to_jsonb(b) || jsonb_build_object(
    'id', bk, 'reservation_number', 'ZZTEST-STF1', 'lifecycle_status', 'confirmed',
    'status', 'confirmed', 'pre_event_ready', 'true', 'booking_origin', 'website',
    'event_date', '2031-06-14', 'start_time', '18:00:00', 'end_time', '22:00:00', 'bar_package', 'none',
    'required_staff_roles', '[]'::jsonb, 'no_staff_needed', false,
    'ghl_contact_id', NULL, 'ghl_appointment_id', NULL))).*
  FROM bookings b WHERE b.status <> 'cancelled' ORDER BY b.created_at DESC LIMIT 1;

  INSERT INTO bookings
  SELECT (jsonb_populate_record(NULL::bookings, to_jsonb(b) || jsonb_build_object(
    'id', bx, 'reservation_number', 'ZZTEST-STFX', 'booking_origin', 'external',
    'event_date', '2031-07-01'))).*
  FROM bookings b WHERE b.id = bk;

  -- S1 legacy rule unchanged: no roles, no flag, no staff -> "No staff assigned"
  r := booking_readiness(bk);
  SELECT string_agg(e->>'code', ',' ORDER BY e->>'code') INTO codes FROM jsonb_array_elements(r->'unmet') e;
  IF (r->>'ready')::boolean OR codes <> 'no_staff' OR r->>'staffing_mode' <> 'legacy'
     OR r->'unmet'->0->>'message' <> 'No staff assigned' THEN
    RAISE EXCEPTION 'FAIL S1 legacy rule: %', r; END IF;
  log := log || 'S1 ';

  -- S2 "No staff needed" moves the booking on by itself
  r := admin_set_booking_staffing(bk, true, ARRAY['production']);
  SELECT lifecycle_status INTO lc FROM bookings WHERE id = bk;
  IF NOT (r->>'ready')::boolean OR lc <> 'pre_event_ready' OR (SELECT cardinality(required_staff_roles) FROM bookings WHERE id = bk) <> 0 THEN
    RAISE EXCEPTION 'FAIL S2 no staff needed: lc=% r=%', lc, r; END IF;
  IF NOT EXISTS (SELECT 1 FROM booking_events WHERE booking_id = bk AND event_type = 'staffing_requirements_changed') THEN
    RAISE EXCEPTION 'FAIL S2 no audit event'; END IF;
  log := log || 'S2 ';

  -- S3 required roles: demoted, each missing role named
  r := admin_set_booking_staffing(bk, false, ARRAY['cleaning', 'production', 'production']);
  SELECT lifecycle_status INTO lc FROM bookings WHERE id = bk;
  IF (r->>'ready')::boolean OR lc <> 'confirmed'
     OR (SELECT required_staff_roles FROM bookings WHERE id = bk) <> ARRAY['production', 'cleaning']
     OR r->'unmet'->0->>'message' <> 'Assign and confirm staff for: Production, Cleaning' THEN
    RAISE EXCEPTION 'FAIL S3 roles: lc=% r=%', lc, r; END IF;
  raised := false;
  BEGIN PERFORM admin_set_booking_staffing(bk, false, ARRAY['dj']);
  EXCEPTION WHEN invalid_parameter_value THEN raised := true; END;
  IF NOT raised THEN RAISE EXCEPTION 'FAIL S3 unknown role accepted'; END IF;
  log := log || 'S3 ';

  -- S4 producer assigned: no rate stamped (pay follows the person's rate on the
  -- Staff page, 20261207150000); pending blocks the role
  INSERT INTO booking_staff_assignments (booking_id, staff_id, assignment_role, assignment_type, scheduled_start_time, scheduled_end_time)
  VALUES (bk, s_prod, 'Production', 'other', '18:00', '22:00') RETURNING id INTO a_prod;
  IF (SELECT pay_override_mode FROM booking_staff_assignments WHERE id = a_prod) IS NOT NULL
     OR (SELECT pay_hourly_rate FROM booking_staff_assignments WHERE id = a_prod) IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL S4 a rate was stamped on the assignment'; END IF;
  r := booking_readiness(bk);
  SELECT string_agg(e->>'code', ',' ORDER BY e->>'code') INTO codes FROM jsonb_array_elements(r->'unmet') e;
  IF codes <> 'no_staff,staff_pending' OR r->'unmet'->0->'roles' <> '["cleaning"]'::jsonb THEN
    RAISE EXCEPTION 'FAIL S4 pending producer: %', r; END IF;
  log := log || 'S4 ';

  -- S5 office changes the rate before the job: allowed, label kept
  PERFORM admin_set_assignment_pay(a_prod, 'hourly', NULL, NULL, 65, 'Lead producer');
  IF (SELECT pay_hourly_rate FROM booking_staff_assignments WHERE id = a_prod) <> 65
     OR (SELECT pay_label FROM booking_staff_assignments WHERE id = a_prod) <> 'Lead producer' THEN
    RAISE EXCEPTION 'FAIL S5 rate change'; END IF;
  raised := false;
  BEGIN PERFORM admin_set_assignment_pay(a_prod, 'hourly', NULL, NULL, 0, NULL);
  EXCEPTION WHEN invalid_parameter_value THEN raised := true; END;
  IF NOT raised THEN RAISE EXCEPTION 'FAIL S5 zero rate accepted'; END IF;
  raised := false;
  BEGIN UPDATE booking_staff_assignments SET pay_hourly_rate = 99 WHERE id = a_prod;
  EXCEPTION WHEN insufficient_privilege THEN raised := true; END;
  IF NOT raised THEN RAISE EXCEPTION 'FAIL S5 direct rate write allowed'; END IF;
  log := log || 'S5 ';

  -- S6 accepted producer + accepted cleaner; a pending extra (not required) never blocks
  UPDATE booking_staff_assignments SET response_status = 'accepted' WHERE id = a_prod;
  INSERT INTO booking_staff_assignments (booking_id, staff_id, assignment_role, assignment_type, cleaning_type)
  VALUES (bk, s_clean, 'Custodial', 'cleaning', 'regular') RETURNING id INTO a_clean;
  INSERT INTO booking_staff_assignments (booking_id, staff_id, assignment_role, assignment_type)
  VALUES (bk, s_asst, 'Assistant', 'other') RETURNING id INTO a_asst;
  r := booking_readiness(bk);
  IF (r->>'ready')::boolean THEN RAISE EXCEPTION 'FAIL S6 ready before cleaner accepted: %', r; END IF;
  UPDATE booking_staff_assignments SET response_status = 'accepted' WHERE id = a_clean;
  SELECT lifecycle_status INTO lc FROM bookings WHERE id = bk;
  r := booking_readiness(bk);
  IF NOT (r->>'ready')::boolean OR lc <> 'pre_event_ready' THEN
    RAISE EXCEPTION 'FAIL S6 roles covered, pending assistant should not block: lc=% r=%', lc, r; END IF;
  log := log || 'S6 ';

  -- S7 back to the legacy rule (roles cleared): the pending assistant blocks again
  PERFORM admin_set_booking_staffing(bk, false, '{}'::text[]);
  SELECT lifecycle_status INTO lc FROM bookings WHERE id = bk;
  IF lc <> 'confirmed' THEN RAISE EXCEPTION 'FAIL S7 legacy should demote on pending: %', lc; END IF;
  log := log || 'S7 ';

  -- S8 same person twice on a booking is refused
  raised := false;
  BEGIN
    INSERT INTO booking_staff_assignments (booking_id, staff_id, assignment_role, assignment_type, cleaning_type)
    VALUES (bk, s_clean, 'Custodial', 'cleaning', 'regular');
  EXCEPTION WHEN unique_violation THEN raised := true; END;
  IF NOT raised THEN RAISE EXCEPTION 'FAIL S8 duplicate booking assignment allowed'; END IF;
  log := log || 'S8 ';

  -- S9 standalone duplicate (same person, day, start) refused; another start is fine
  INSERT INTO booking_staff_assignments (booking_id, staff_id, assignment_role, assignment_type, cleaning_type, scheduled_date, scheduled_start_time)
  VALUES (NULL, s_clean, 'cleaner', 'cleaning', 'regular', '2031-06-20', '09:00') RETURNING id INTO a_sa;
  raised := false;
  BEGIN
    INSERT INTO booking_staff_assignments (booking_id, staff_id, assignment_role, assignment_type, cleaning_type, scheduled_date, scheduled_start_time)
    VALUES (NULL, s_clean, 'cleaner', 'cleaning', 'regular', '2031-06-20', '09:00');
  EXCEPTION WHEN unique_violation THEN raised := true; END;
  IF NOT raised THEN RAISE EXCEPTION 'FAIL S9 duplicate standalone job allowed'; END IF;
  INSERT INTO booking_staff_assignments (booking_id, staff_id, assignment_role, assignment_type, cleaning_type, scheduled_date, scheduled_start_time)
  VALUES (NULL, s_clean, 'cleaner', 'cleaning', 'regular', '2031-06-20', '15:00');
  log := log || 'S9 ';

  -- S10 completed producer is paid hours x the assignment rate, with the label
  UPDATE booking_staff_assignments SET status = 'completed' WHERE id = a_prod;
  SELECT count(*), sum(amount), max(description) INTO n, amt, descr FROM staff_payroll_items WHERE assignment_id = a_prod;
  IF n <> 1 OR amt <> 260.00 OR descr <> 'Lead producer' THEN
    RAISE EXCEPTION 'FAIL S10 hourly pay: n=% amt=% descr=%', n, amt, descr; END IF;
  -- a second calculated line for the same assignment is impossible
  raised := false;
  BEGIN
    INSERT INTO staff_payroll_items (assignment_id, staff_id, pay_category, pay_type, amount, description)
    VALUES (a_prod, s_prod, 'hourly_production', 'production', 260, 'dup');
  EXCEPTION WHEN unique_violation THEN raised := true; END;
  IF NOT raised THEN RAISE EXCEPTION 'FAIL S10 second calculated line allowed'; END IF;
  log := log || 'S10 ';

  -- S11 standalone hourly job with a label (non-Production role), as admin
  INSERT INTO booking_staff_assignments (booking_id, staff_id, assignment_role, assignment_type, scheduled_date,
                                         scheduled_start_time, scheduled_end_time, pay_override_mode, pay_hourly_rate, pay_label, status)
  VALUES (NULL, s_asst, 'Assistant', 'support', '2031-06-21', '10:00', '13:30', 'hourly', 30, 'Event setup', 'completed')
  RETURNING id INTO a_x;
  SELECT count(*), sum(amount), max(description) INTO n, amt, descr FROM staff_payroll_items WHERE assignment_id = a_x;
  IF n <> 1 OR amt <> 105.00 OR descr <> 'Event setup' THEN
    RAISE EXCEPTION 'FAIL S11 standalone hourly job: n=% amt=% descr=%', n, amt, descr; END IF;
  log := log || 'S11 ';

  -- S12 a non-admin caller cannot create an assignment carrying its own pay
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', gen_random_uuid())::text, true);
  raised := false;
  BEGIN
    INSERT INTO booking_staff_assignments (booking_id, staff_id, assignment_role, assignment_type, scheduled_date, pay_override_mode, pay_hourly_rate)
    VALUES (NULL, s_asst, 'Assistant', 'support', '2031-06-22', 'hourly', 900);
  EXCEPTION WHEN insufficient_privilege THEN raised := true; END;
  PERFORM set_config('request.jwt.claims', '', true);
  IF NOT raised THEN RAISE EXCEPTION 'FAIL S12 non-admin set pay on insert'; END IF;
  log := log || 'S12 ';

  -- S13 Assistant per event: own flat fee when set, $80 otherwise
  UPDATE booking_staff_assignments SET status = 'completed', response_status = 'accepted' WHERE id = a_asst;
  SELECT sum(amount) INTO amt FROM staff_payroll_items WHERE assignment_id = a_asst;
  IF amt IS DISTINCT FROM 80.00 AND (SELECT hourly_rate FROM staff_members WHERE id = s_asst) = 0 THEN
    RAISE EXCEPTION 'FAIL S13 assistant default $80: %', amt; END IF;
  UPDATE staff_members SET hourly_rate = 95 WHERE id = s_asst;
  PERFORM populate_staff_payroll_items(a_asst, false);
  SELECT sum(amount), max(description) INTO amt, descr FROM staff_payroll_items WHERE assignment_id = a_asst;
  IF amt <> 95 OR descr NOT LIKE '%($95.00)' THEN
    RAISE EXCEPTION 'FAIL S13 assistant own fee: % %', amt, descr; END IF;
  log := log || 'S13 ';

  -- S14 external booking: a producer is enough when only production is required (no cleaner)
  PERFORM admin_set_booking_staffing(bx, false, ARRAY['production']);
  INSERT INTO booking_staff_assignments (booking_id, staff_id, assignment_role, assignment_type, response_status)
  VALUES (bx, s_prod, 'Production', 'other', 'accepted');
  SELECT lifecycle_status INTO lc FROM bookings WHERE id = bx;
  r := booking_readiness(bx);
  IF NOT (r->>'ready')::boolean OR lc <> 'pre_event_ready' THEN
    RAISE EXCEPTION 'FAIL S14 external without cleaner: lc=% r=%', lc, r; END IF;
  log := log || 'S14 ';

  -- S15 (1dfqjx6y5nt, 2026-12-07) the admin lowers the person's rate on the
  -- Staff page before the job: payroll pays the new rate, nothing stamped.
  SELECT id INTO a_x FROM booking_staff_assignments WHERE booking_id = bx AND staff_id = s_prod;
  IF (SELECT pay_override_mode FROM booking_staff_assignments WHERE id = a_x) IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL S15 rate stamped on insert'; END IF;
  UPDATE staff_members SET hourly_rate = 40 WHERE id = s_prod;
  UPDATE booking_staff_assignments SET scheduled_start_time = '18:00', scheduled_end_time = '22:00' WHERE id = a_x;
  UPDATE booking_staff_assignments SET status = 'completed' WHERE id = a_x;
  SELECT count(*), sum(amount), max(rate) INTO n, amt, descr FROM staff_payroll_items WHERE assignment_id = a_x;
  IF n <> 1 OR amt <> 160.00 OR descr::numeric <> 40 THEN
    RAISE EXCEPTION 'FAIL S15 staff rate change not applied: n=% amt=% rate=%', n, amt, descr; END IF;
  log := log || 'S15 ';

  RAISE EXCEPTION 'STAFFING_SCENARIOS_PASS %', log;
END
$$;
