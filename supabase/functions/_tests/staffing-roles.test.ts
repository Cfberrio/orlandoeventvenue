import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Staffing per booking + pay rates (Luis, 2026-11-30). Behaviour is proven
// against production by supabase/tests/staffing_roles_scenarios.sql (S1-S14,
// always rolls back); these checks keep the migration from silently regressing.
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const mig = read("supabase/migrations/20261201112000_staffing_roles_pay_rates.sql");
const section = (from: string, to: string) => mig.slice(mig.indexOf(from), mig.indexOf(to, mig.indexOf(from)));

describe("readiness: staffing per booking", () => {
  const rule = section("FUNCTION public.evaluate_booking_readiness", "FUNCTION public.trg_readiness_on_booking");

  it("backfill is the column defaults, so existing bookings keep the legacy rule", () => {
    expect(mig).toMatch(/ADD COLUMN IF NOT EXISTS required_staff_roles text\[\] NOT NULL DEFAULT '\{\}'::text\[\]/);
    expect(mig).toMatch(/ADD COLUMN IF NOT EXISTS no_staff_needed boolean NOT NULL DEFAULT false/);
    expect(mig).not.toMatch(/UPDATE public\.bookings\s+SET required_staff_roles\s*=\s*ARRAY/);
    expect(rule).toMatch(/WHEN cardinality\(v_roles\) > 0 THEN 'roles'\s+ELSE 'legacy' END/);
  });

  it("legacy branch is the old rule: no staff, pending and declined all block", () => {
    const legacy = rule.slice(rule.indexOf("IF v_mode = 'legacy' THEN"), rule.indexOf("ELSIF v_mode = 'roles' THEN"));
    expect(legacy).toMatch(/IF v_total = 0 THEN[\s\S]*'No staff assigned'/);
    expect(legacy).toMatch(/'code', 'staff_pending'/);
    expect(legacy).toMatch(/'code', 'staff_rejected'/);
  });

  it("no_staff_needed skips the staff part; roles need one accepted person each", () => {
    expect(rule).toMatch(/v_mode := CASE WHEN v_no_staff THEN 'none'/);
    expect(rule).toMatch(/WHERE NOT EXISTS \(SELECT 1 FROM a WHERE a\.role_key = r\.role_key AND a\.resp = 'accepted'\)/);
    expect(rule).toMatch(/'staff_exempt', false/);
  });

  it("no role (cleaning included) is required by default", () => {
    expect(mig).not.toMatch(/DEFAULT '\{cleaning/);
    expect(mig).not.toMatch(/booking_origin[^\n]*'external'[^\n]*cleaning/);
  });

  it("changing requirements recomputes the lifecycle, through an audited admin RPC", () => {
    expect(mig).toMatch(/OR NEW\.required_staff_roles IS DISTINCT FROM OLD\.required_staff_roles\s+OR NEW\.no_staff_needed IS DISTINCT FROM OLD\.no_staff_needed/);
    const rpc = section("FUNCTION public.admin_set_booking_staffing", "REVOKE ALL ON FUNCTION public.admin_set_booking_staffing");
    expect(rpc).toMatch(/PERFORM public\._assert_admin_or_service\(\);/);
    expect(rpc).toMatch(/'staffing_requirements_changed'/);
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION public\.admin_set_booking_staffing\(uuid, boolean, text\[\]\) FROM PUBLIC, anon;/);
  });
});

describe("assignment pay rates", () => {
  const guard = section("FUNCTION public.trg_guard_pay_override", "DROP TRIGGER IF EXISTS trg_guard_pay_override");

  it("the guard trigger fires on insert and update", () => {
    expect(mig).toMatch(/BEFORE INSERT OR UPDATE ON public\.booking_staff_assignments\s+FOR EACH ROW EXECUTE FUNCTION public\.trg_guard_pay_override\(\)/);
  });

  // 1dfqjx6y5nt (Luis, 2026-12-07): the rate on the Staff page is what payroll
  // pays. The old $50/h stamp on Production jobs overrode it.
  it("a new assignment is not stamped with a fixed rate; the person's Staff-page rate applies", () => {
    const fix = read("supabase/migrations/20261207150000_staff_rate_is_source_of_truth.sql");
    const fn = fix.slice(fix.indexOf("CREATE OR REPLACE FUNCTION public.trg_guard_pay_override"));
    expect(fn).not.toMatch(/50\.00/);
    expect(fn).not.toMatch(/NEW\.pay_override_mode := 'hourly'/);
    expect(fn).toMatch(/AND NEW\.pay_hourly_rate IS NULL AND NEW\.pay_label IS NULL THEN\s+-- [^\n]*\n\s+RETURN NEW;/);
    // the office-only and RPC-only guards are kept
    expect(fn).toMatch(/NOT public\._is_admin_or_service\(\) THEN\s+RAISE EXCEPTION 'only the office can set pay on an assignment'/);
    expect(fn).toMatch(/RAISE EXCEPTION 'pay overrides change only through admin_set_assignment_pay'/);
  });

  it("only admin/service may insert an assignment carrying its own pay; updates go through the RPC", () => {
    expect(guard).toMatch(/NOT public\._is_admin_or_service\(\) THEN\s+RAISE EXCEPTION 'only the office can set pay on an assignment' USING ERRCODE = '42501'/);
    expect(guard).toMatch(/NEW\.pay_hourly_rate, NEW\.pay_label\)\s+IS DISTINCT FROM/);
  });

  it("admin_set_assignment_pay accepts mode hourly with a rate cap, refuses paid lines, and resets the writer flag", () => {
    const fn = section("CREATE OR REPLACE FUNCTION public.admin_set_assignment_pay", "REVOKE ALL ON FUNCTION public.admin_set_assignment_pay");
    expect(mig).toMatch(/DROP FUNCTION IF EXISTS public\.admin_set_assignment_pay\(uuid, text, numeric, text\);/);
    expect(fn).toMatch(/p_mode NOT IN \('computed', 'override', 'excluded', 'hourly'\)/);
    expect(fn).toMatch(/p_rate IS NULL OR p_rate <= 0 OR p_rate > 1000/);
    expect(fn).toMatch(/already paid; add a bonus or deduction instead/);
    expect(fn).toMatch(/PERFORM set_config\('oev\.pay_override_writer', '', true\);/);
  });

  it("payroll uses the assignment rate and label (in-place, anchored patch)", () => {
    expect(mig).toMatch(/IF v_staff\.payroll_type = 'hourly' OR v_assignment\.pay_override_mode = 'hourly' THEN/);
    expect(mig).toMatch(/THEN v_assignment\.pay_hourly_rate/);
    expect(mig).toMatch(/hourly anchor not found/);
    expect(mig).toMatch(/assistant anchor not found/);
  });

  it("CHECK keeps the hourly rate only on mode hourly and caps it", () => {
    expect(mig).toMatch(/pay_override_mode = 'hourly' AND pay_override_amount IS NULL AND pay_hourly_rate > 0 AND pay_hourly_rate <= 1000/);
  });
});

describe("duplicate pay is impossible", () => {
  it("standalone jobs get a duplicate guard (same person, day and start)", () => {
    const fn = section("FUNCTION public.trg_reject_duplicate_assignment", "DROP TRIGGER IF EXISTS trg_reject_duplicate_assignment");
    expect(fn).toMatch(/hashtextextended\('standalone:'/);
    expect(fn).toMatch(/scheduled_start_time IS NOT DISTINCT FROM NEW\.scheduled_start_time/);
    expect(fn).toMatch(/USING ERRCODE = '23505'/);
    expect(mig).toMatch(/BEFORE INSERT OR UPDATE OF booking_id, staff_id, status, scheduled_date, scheduled_start_time/);
  });

  it("one calculated pay line per assignment and category", () => {
    expect(mig).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS staff_payroll_items_one_calculated_line_uidx\s+ON public\.staff_payroll_items \(assignment_id, pay_category\)\s+WHERE assignment_id IS NOT NULL AND pay_category NOT IN \('bonus', 'deduction'\)/);
  });

  it("one active assignment per person per booking, once legacy duplicates are gone", () => {
    expect(mig).toMatch(/GROUP BY booking_id, staff_id HAVING count\(\*\) > 1/);
    expect(mig).toMatch(/CREATE UNIQUE INDEX booking_staff_assignments_one_per_staff_uidx/);
  });
});

describe("standalone hourly jobs never get a cleaning reminder", () => {
  it("the reminder only picks jobs with a cleaning type", () => {
    const fn = read("supabase/functions/send-standalone-cleaning-reminder/index.ts");
    expect(fn).toMatch(/\.not\('cleaning_type', 'is', null\)/);
  });
});
