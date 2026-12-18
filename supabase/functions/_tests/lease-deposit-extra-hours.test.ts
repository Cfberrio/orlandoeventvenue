// ClickUp 1dfqjx70rt4 (Luis 12/18): weekend social fee, free monthly hours,
// paying a lease invoice from the deposit.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { refuseAction } from "../_shared/invoice-actions";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const MIGRATION = "supabase/migrations/20261218190000_lease_extra_hours_weekend_fee_deposit.sql";
const pending = { payment_status: "pending", paid_at: null, stripe_session_id: "cs_1", lease_tenant_id: "t1" };

describe("apply_deposit action", () => {
  it("is only for open lease invoices", () => {
    expect(refuseAction(pending, { action: "apply_deposit", kind: "invoice" })).toBeNull();
    expect(refuseAction({ ...pending, lease_tenant_id: null }, { action: "apply_deposit", kind: "invoice" })).toMatch(/not on a lease/);
    expect(refuseAction(pending, { action: "apply_deposit", kind: "addon" })).not.toBeNull();
    expect(refuseAction({ ...pending, recurring_template_only: true }, { action: "apply_deposit", kind: "invoice" })).toMatch(/recurring schedule/);
    expect(refuseAction({ ...pending, paid_at: "2026-12-18" }, { action: "apply_deposit", kind: "invoice" })).toMatch(/already paid/);
    expect(refuseAction({ ...pending, payment_status: "processing" }, { action: "apply_deposit", kind: "invoice" })).toMatch(/ACH/);
  });

  it("manage-invoice closes Stripe before the RPC and the RPC is service-role only", () => {
    const fn = read("supabase/functions/manage-invoice/index.ts");
    expect(fn.indexOf("checkout.sessions.expire")).toBeGreaterThan(0);
    expect(fn.indexOf('rpc("apply_lease_deposit_to_invoice"')).toBeGreaterThan(fn.indexOf("checkout.sessions.expire"));
    const sql = read(MIGRATION);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.apply_lease_deposit_to_invoice\(uuid, uuid, text\) FROM PUBLIC, anon, authenticated/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.apply_lease_deposit_to_invoice\(uuid, uuid, text\) TO service_role/);
    // A pay link opened while the admin was closing the old one blocks the deposit payment.
    expect(sql).toMatch(/v_inv\.stripe_session_id IS DISTINCT FROM p_session/);
    expect(fn).toMatch(/p_session: row\.stripe_session_id \?\? null/);
    // The deposit is checked before any Stripe link is closed.
    expect(fn.indexOf("does not cover this invoice")).toBeLessThan(fn.indexOf("checkout.sessions.expire"));
    // Locks the invoice and the lease, refuses deposit invoices and short deposits.
    expect(sql).toMatch(/FROM public\.invoices WHERE id = p_invoice FOR UPDATE/);
    expect(sql).toMatch(/A deposit invoice cannot be paid from the deposit/);
    expect(sql).toMatch(/is less than the invoice/);
  });

  it("revenue reports skip invoices paid from the deposit", () => {
    expect(read(MIGRATION)).toMatch(/paid_offline_method IS DISTINCT FROM 'deposit'/);
    expect(read("src/hooks/useRevenueData.ts")).toMatch(/paid_offline_method\.neq\.deposit/);
  });
});

describe("stripe-webhook flags a Stripe payment on an invoice paid offline or from the deposit", () => {
  it("alerts on a second payment even with no stored intent", () => {
    const wh = read("supabase/functions/stripe-webhook/index.ts");
    expect(wh).toMatch(/const paidOffline = !storedIntent && Boolean\(offlineMethod\)/);
    expect(wh).toMatch(/INVOICE_READ_COLUMNS =[\s\S]{0,400}paid_offline_method/);
    expect(wh).toMatch(/select\("stripe_payment_intent_id, paid_offline_method"\)/);
  });
});

describe("weekend social fee and free hours in SQL", () => {
  const sql = read(MIGRATION);
  it("adds the fee only on Friday/Saturday approvals, once, and drops it unless invoiced", () => {
    expect(sql).toMatch(/extract\(isodow FROM v_r\.event_date\) IN \(5, 6\)/);
    expect(sql).toMatch(/ON CONFLICT \(social_request_id\) WHERE social_request_id IS NOT NULL DO NOTHING/);
    expect(sql).toMatch(/DELETE FROM public\.lease_charges WHERE social_request_id = v_r\.id AND status <> 'invoiced'/);
  });
  it("counts free hours under a per-tenant-month lock and bills per hour or portion", () => {
    expect(sql).toMatch(/pg_advisory_xact_lock\(hashtext\('lease_extra_hours:'/);
    expect(sql).toMatch(/v_billed := ceil\(p_hours - v_free\)/);
    expect(sql).toMatch(/\(p_hours \* 4\) <> trunc\(p_hours \* 4\)/);
  });
});
