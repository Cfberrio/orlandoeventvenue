import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// ClickUp 1dfqjx6wgtn (2026-12-01).
//
// booking_staff_assignments has two FKs to staff_members (staff_id and, since
// 2026-04-29, customer_contacted_by). An embed without the FK hint fails with
// PGRST201 "more than one relationship was found": reschedule-booking never
// told staff about date/time changes, and sync-ghl-calendar read the error as
// "no staff" and never added staff to GHL appointments.

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "_tests") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith("types.ts")) out.push(p);
  }
  return out;
}

describe("staff_members embeds from booking_staff_assignments carry the FK hint", () => {
  const files = [...walk("supabase/functions"), ...walk("src")]
    .filter((f) => readFileSync(f, "utf8").includes("booking_staff_assignments"));

  it("scans the files that touch assignments", () => {
    expect(files.length).toBeGreaterThan(5);
  });

  for (const f of files) {
    it(f, () => {
      const src = readFileSync(f, "utf8");
      expect(src).not.toMatch(/staff_members(!inner)?\s*\(/);
    });
  }

  it("reschedule-booking and sync-ghl-calendar use staff_id_fkey", () => {
    expect(readFileSync("supabase/functions/reschedule-booking/index.ts", "utf8"))
      .toContain("staff_members!booking_staff_assignments_staff_id_fkey(full_name, email)");
    expect(readFileSync("supabase/functions/sync-ghl-calendar/index.ts", "utf8"))
      .toContain("staff_members!booking_staff_assignments_staff_id_fkey!inner(email, full_name)");
  });
});

describe("manual-balance policies", () => {
  const mig = readFileSync("supabase/migrations/20261201140000_manual_balance_policies.sql", "utf8");

  it("creates both policies with balance links off", () => {
    expect(mig).toContain("'WEBSITE_MANUAL_BALANCE'");
    expect(mig).toContain("'WEBSITE_MANUAL_BALANCE_SERIES_DAY'");
    expect(mig).toContain("ON CONFLICT (policy_name) DO NOTHING");
  });

  it("auto_fix_missing_jobs skips what the policy turns off, and fails loudly on anchor drift", () => {
    expect(mig).toContain("bp.send_balance_emails = false");
    expect(mig).toContain("bp.include_host_report = false");
    expect(mig).toContain("expected exactly 1 balance anchor");
    expect(mig).toContain("expected exactly 1 host report anchor");
  });

  it("daily-health-check does not flag policy-disabled jobs or website variants", () => {
    const hc = readFileSync("supabase/functions/daily-health-check/index.ts", "utf8");
    expect(hc).toContain('policyAllows(policy, "send_balance_emails")');
    expect(hc).toContain("allowedHostReportJobs(policy)");
    expect(hc).toContain('!String(policy).startsWith("WEBSITE_")');
  });
});
