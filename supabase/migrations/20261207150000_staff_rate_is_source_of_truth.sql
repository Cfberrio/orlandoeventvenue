-- ClickUp 1dfqjx6y5nt (Luis, 2026-12-07): "I shouldn't have to decide pay type
-- per person. The admin edits each person's role and pay on the dashboard."
--
-- The Staff page already stores pay per person (staff_members.payroll_type +
-- hourly_rate) and populate_staff_payroll_items reads it. But since
-- 20261201112000 every new Production assignment of an hourly person was
-- stamped with a fixed $50/h (pay_override_mode 'hourly'). Payroll uses the
-- stamped rate before the person's rate, so lowering someone to $40/h on the
-- Staff page changed nothing for Production jobs.
--
-- Change: no automatic stamp on INSERT. A new assignment pays the person's
-- rate from the Staff page, read when the pay line is built (job completed or
-- hours saved). A rate set on one job by the office (admin_set_assignment_pay)
-- still wins, and paid lines never change.
--
-- Verified before writing: 0 assignments carry pay_override_mode = 'hourly',
-- so no existing job keeps a frozen rate. Giezer Mendoza and Pablo Torres
-- (Production, hourly) are on $50/h on the Staff page: pay is unchanged today.
-- Everything else in the function is the live definition, unchanged.

CREATE OR REPLACE FUNCTION public.trg_guard_pay_override()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.pay_override_mode IS NULL AND NEW.pay_override_amount IS NULL
       AND NEW.pay_hourly_rate IS NULL AND NEW.pay_label IS NULL THEN
      -- Pay comes from the person's rate on the Staff page.
      RETURN NEW;
    END IF;
    IF COALESCE(current_setting('oev.pay_override_writer', true), '') <> 'on'
       AND NOT public._is_admin_or_service() THEN
      RAISE EXCEPTION 'only the office can set pay on an assignment' USING ERRCODE = '42501';
    END IF;
    NEW.pay_label := NULLIF(btrim(COALESCE(NEW.pay_label, '')), '');
    IF NEW.pay_override_mode IS NOT NULL THEN
      NEW.pay_override_by := COALESCE(NEW.pay_override_by, auth.uid());
      NEW.pay_override_at := COALESCE(NEW.pay_override_at, now());
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.pay_override_mode, NEW.pay_override_amount, NEW.pay_override_reason, NEW.pay_override_by, NEW.pay_override_at,
      NEW.pay_hourly_rate, NEW.pay_label)
     IS DISTINCT FROM (OLD.pay_override_mode, OLD.pay_override_amount, OLD.pay_override_reason, OLD.pay_override_by, OLD.pay_override_at,
      OLD.pay_hourly_rate, OLD.pay_label)
     AND COALESCE(current_setting('oev.pay_override_writer', true), '') <> 'on' THEN
    RAISE EXCEPTION 'pay overrides change only through admin_set_assignment_pay' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;
