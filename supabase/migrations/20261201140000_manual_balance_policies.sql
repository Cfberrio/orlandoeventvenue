-- Manual-balance booking policies + auto_fix_missing_jobs honors policies.
-- ClickUp 1dfqjx6wgtn (Daniel Wicker, Mon-Fri week series, Luis 2026-12-01).
--
-- Problem: an admin who invoices a booking's remaining balance by hand had no
-- durable way to turn the automatic balance links off, and the extra days of a
-- multi-day series had no way to skip the 30/7/1-day reminders (the guest got
-- them once per day). Cancelling the jobs did not stick: the hourly
-- auto-fix-missing-jobs cron (:15) re-created any host report chain with no
-- pending job (seen 2026-11-30 16:15 UTC on OEV-HTGH2M/24TDJQ/NPHECJ/32F6WM),
-- and a reschedule, staff acceptance or "Record payment" re-creates balance
-- links.
--
-- The edge functions already honor booking_policies (CM2-15):
-- schedule-balance-payment and process-scheduled-jobs skip balance links when
-- send_balance_emails=false; schedule-host-report-reminders and
-- process-scheduled-jobs drop the 30/7/1 steps that are off. Two new policies
-- carry those switches, and auto_fix_missing_jobs stops "repairing" what a
-- policy turns off (otherwise it would call the schedulers every hour forever).

INSERT INTO public.booking_policies (
  id, policy_name, description,
  requires_payment, include_host_report, send_deposit_emails, send_balance_emails,
  send_pre_event_30d, send_pre_event_7d, send_pre_event_1d,
  send_staff_assignment_emails, send_cleaning_report, send_customer_confirmation,
  auto_lifecycle_transitions, requires_staff_assignment
) VALUES
  ('5d0b2c8e-6f1a-4c3e-9a7b-1e2d3c4b5a61', 'WEBSITE_MANUAL_BALANCE',
   'Website flow; remaining balance is invoiced by an admin (no automatic balance links)',
   true, true, true, false,
   true, true, true,
   true, true, true,
   true, false),
  ('5d0b2c8e-6f1a-4c3e-9a7b-1e2d3c4b5a62', 'WEBSITE_MANUAL_BALANCE_SERIES_DAY',
   'Extra day of a multi-day series: manual balance, no 30/7/1-day reminders (the first day sends them)',
   true, true, true, false,
   false, false, false,
   true, true, true,
   true, false)
ON CONFLICT (policy_name) DO NOTHING;

DO $mig$
DECLARE
  v_def text;
  v_new text;
  v_balance_anchor constant text := $a$AND b.lifecycle_status IN ('confirmed', 'pre_event_ready')$a$;
  v_host_anchor constant text := $a$AND NOT EXISTS (SELECT 1 FROM booking_host_reports WHERE booking_id = b.id)$a$;
BEGIN
  v_def := pg_get_functiondef('public.auto_fix_missing_jobs()'::regprocedure);

  -- Idempotent: already patched.
  IF position('booking_policies' IN v_def) > 0 THEN
    RETURN;
  END IF;

  IF (length(v_def) - length(replace(v_def, v_balance_anchor, ''))) / length(v_balance_anchor) <> 1 THEN
    RAISE EXCEPTION 'auto_fix_missing_jobs: expected exactly 1 balance anchor';
  END IF;
  IF (length(v_def) - length(replace(v_def, v_host_anchor, ''))) / length(v_host_anchor) <> 1 THEN
    RAISE EXCEPTION 'auto_fix_missing_jobs: expected exactly 1 host report anchor';
  END IF;

  v_new := replace(v_def, v_balance_anchor, v_balance_anchor || $p$
      -- policy collects no automatic balance (manual invoice / no payment)
      AND NOT EXISTS (
        SELECT 1 FROM booking_policies bp
        WHERE bp.id = b.policy_id
          AND (bp.requires_payment = false OR bp.send_balance_emails = false)
      )$p$);

  v_new := replace(v_new, v_host_anchor, v_host_anchor || $p$
      -- policy turns every 30/7/1-day step off: nothing to repair
      AND NOT EXISTS (
        SELECT 1 FROM booking_policies bp
        WHERE bp.id = b.policy_id
          AND (bp.include_host_report = false
               OR (bp.send_pre_event_30d = false
                   AND bp.send_pre_event_7d = false
                   AND bp.send_pre_event_1d = false))
      )$p$);

  EXECUTE v_new;
END
$mig$;
