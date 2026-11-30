import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Luis 2026-11-30: gross/net, external row, cancelled reservations, refunds.
// Behaviour was proven against production with a rolled-back dry-run
// (daily = monthly = export = summary to the cent; refund cap, idempotency,
// grants). These checks keep the migration from regressing.
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const mig = read("supabase/migrations/20261201101000_reports_refunds_gross_net.sql");
const section = (from: string, to: string) => {
  const start = mig.indexOf(from);
  expect(start).toBeGreaterThanOrEqual(0);
  return mig.slice(start, mig.indexOf(to, start + from.length));
};

describe("booking_refunds table", () => {
  const table = section("CREATE TABLE IF NOT EXISTS public.booking_refunds", "CREATE OR REPLACE FUNCTION public._cancelled_collections_unchecked");

  it("has the agreed columns and constraints", () => {
    expect(table).toMatch(/booking_id uuid NOT NULL REFERENCES public\.bookings\(id\)/);
    expect(table).toMatch(/amount numeric\(10,2\) NOT NULL CHECK \(amount > 0\)/);
    expect(table).toMatch(/refunded_at timestamptz NOT NULL/);
    expect(table).toMatch(/stripe_refund_id text UNIQUE/);
    expect(table).toMatch(/recorded_by uuid/);
  });

  it("RLS on, no policies, no table access for anon or authenticated", () => {
    expect(table).toMatch(/ALTER TABLE public\.booking_refunds ENABLE ROW LEVEL SECURITY/);
    expect(table).not.toMatch(/CREATE POLICY/);
    expect(table).toMatch(/REVOKE ALL ON public\.booking_refunds FROM PUBLIC, anon, authenticated/);
  });
});

describe("ledger and totals", () => {
  const ledger = section("FUNCTION public._revenue_ledger_unchecked", "-- 4. Rollup");
  const rollup = section("CREATE FUNCTION public._revenue_rollup_unchecked", "CREATE FUNCTION public.get_revenue_summary_unchecked");

  it("cancelled money is its own source and refunds come from booking_refunds, negative", () => {
    expect(ledger).toMatch(/'cancelled_collected'/);
    expect(ledger).toMatch(/'cancelled_refund'/);
    expect(ledger).toMatch(/-r\.amount/);
    expect(ledger).toMatch(/FROM public\.booking_refunds r/);
    expect(ledger).not.toMatch(/cancelled_kept|cancelled_unrecorded|booking_money_reviews/);
  });

  it("Net = booking + invoice; Gross = Net + card fees; nothing cancelled or external in either", () => {
    expect(rollup).toMatch(
      /COALESCE\(SUM\(l\.amount\) FILTER \(WHERE l\.source IN \('booking', 'invoice'\)\), 0\),\n\s+COALESCE\(SUM\(l\.amount\) FILTER \(WHERE l\.source = 'card_fee'\), 0\),\n\s+COALESCE\(SUM\(l\.amount\) FILTER \(WHERE l\.source IN \('booking', 'invoice', 'card_fee'\)\), 0\)/,
    );
  });

  it("held = collected + (negative) refunds; old kept columns are always 0", () => {
    expect(rollup).toMatch(/0::numeric,\n\s+0::bigint,/);
    expect(rollup).toMatch(/FILTER \(WHERE l\.source IN \('cancelled_collected', 'cancelled_refund'\)\), 0\),\n\s+COUNT\(DISTINCT l\.booking_id\)/);
  });

  it("day and month come from the same rollup", () => {
    expect(mig).toMatch(/_revenue_rollup_unchecked\(p_start_date, p_end_date, 'day'\)/);
    expect(mig).toMatch(/_revenue_rollup_unchecked\(p_start_date, p_end_date, 'month'\)/);
  });

  it("export carries net_amount and gross_amount with the same rules", () => {
    const exp = section("CREATE FUNCTION public.get_revenue_line_items_export_unchecked", "CREATE FUNCTION public.get_revenue_line_items_export(");
    expect(exp).toMatch(/CASE WHEN l\.source IN \('booking', 'invoice'\) THEN l\.amount ELSE 0 END/);
    expect(exp).toMatch(/CASE WHEN l\.source IN \('booking', 'invoice', 'card_fee'\) THEN l\.amount ELSE 0 END/);
    expect(exp).toMatch(/WHEN 'external' THEN 'external_platform'/);
  });
});

describe("admin_record_refund", () => {
  const fn = section("CREATE OR REPLACE FUNCTION public.admin_record_refund(", "-- 8. The BookingDetail");

  it("checks admin, locks the booking, caps at collected, inserts once per Stripe refund", () => {
    expect(fn).toMatch(/PERFORM public\._assert_admin_or_service\(\);/);
    expect(fn).toMatch(/FROM public\.bookings WHERE id = p_booking_id FOR UPDATE/);
    expect(fn).toMatch(/IF v_refunded_before \+ v_amount > v_collected THEN/);
    expect(fn).toMatch(/ON CONFLICT \(stripe_refund_id\) DO NOTHING/);
    expect(fn).toMatch(/'duplicate', true/);
    expect(fn).toMatch(/IF v_id IS NULL THEN/);
  });

  it("only cancelled bookings, no future dates, Stripe needs its id", () => {
    expect(fn).toMatch(/refunds are recorded here only for cancelled bookings/);
    expect(fn).toMatch(/p_refunded_at > now\(\) \+ interval '5 minutes'/);
    expect(fn).toMatch(/v_method = 'stripe' AND v_sid IS NULL/);
  });
});

describe("refund decision patch and grants", () => {
  it("patches admin_record_refund_decision in place with anchor checks", () => {
    const patch = section("DO $patch$", "$patch$;");
    expect(patch).toMatch(/pg_get_functiondef/);
    expect(patch).toMatch(/anchor not found exactly once/);
    expect(patch).toMatch(/INSERT INTO public\.booking_refunds/);
    expect(patch).toMatch(/would exceed what was collected/);
  });

  it("anon never gets the new functions; helpers are service_role only", () => {
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION public\.admin_record_refund\(uuid, numeric, timestamptz, text, text, text\) FROM PUBLIC, anon;/);
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION public\.admin_cancelled_reservations\(date, date\) FROM PUBLIC, anon;/);
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION public\._cancelled_collections_unchecked\(\) FROM PUBLIC, anon, authenticated;/);
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION public\._cancelled_booking_collected\(uuid\) FROM PUBLIC, anon, authenticated;/);
    expect(mig).not.toMatch(/GRANT [A-Z ,]+ TO [a-z_, ]*\banon\b/);
  });

  it("does not touch the revenue writer", () => {
    expect(mig).not.toMatch(/FUNCTION public\.populate_booking_revenue_items/);
  });
});
