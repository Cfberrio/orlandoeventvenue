// One remaining balance for a multi-day series (ClickUp 1dfqjx6wgtn).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "../../..");
const mig = readFileSync(resolve(root, "supabase/migrations/20261204190000_series_week_balance.sql"), "utf8");
const detail = readFileSync(resolve(root, "src/pages/admin/BookingDetail.tsx"), "utf8");
const card = readFileSync(resolve(root, "src/components/admin/SeriesBalanceCard.tsx"), "utf8");

describe("series week balance", () => {
  it("builder is admin-only, serialized and idempotent", () => {
    expect(mig).toMatch(/admin_create_series_balance_invoice[\s\S]*_assert_admin_or_service\(\)/);
    expect(mig).toMatch(/WHERE series_id = v_series ORDER BY id FOR UPDATE/);
    expect(mig).toMatch(/payment_status NOT IN \('void', 'paid'\)[\s\S]*'existing', true/);
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION public\.admin_create_series_balance_invoice\(uuid\) FROM PUBLIC, anon/);
  });

  it("refuses while a per-day balance link is live or a first payment is missing", () => {
    expect(mig).toMatch(/OPEN_STRIPE_LINK/);
    expect(mig).toMatch(/first payment unrecorded/);
  });

  it("paid trigger checks the amount, splits the fee exactly and never raises", () => {
    expect(mig).toMatch(/abs\(v_open - NEW\.amount\) > 0\.01/);
    expect(mig).toMatch(/WHEN v_i = v_n THEN v_fee_left/);
    expect(mig).toMatch(/EXCEPTION WHEN OTHERS THEN/);
    expect(mig).toMatch(/WHEN \(NEW\.series_id IS NOT NULL AND NEW\.payment_status = 'paid' AND OLD\.payment_status IS DISTINCT FROM 'paid'\)/);
  });

  it("series bookings get the week card instead of the per-day balance link", () => {
    expect(detail).toMatch(/booking\.payment_status === "deposit_paid" && !booking\.series_id/);
    expect(detail).toMatch(/<SeriesBalanceCard/);
    expect(card).toMatch(/admin_create_series_balance_invoice/);
    expect(card).toMatch(/"create-invoice"/);
  });
});
