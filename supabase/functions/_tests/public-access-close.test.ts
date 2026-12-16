import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// S-10 / OEV Ops phase 6 (ClickUp 1dfqjx6wk8w).
const root = process.cwd();
const read = (p: string) => readFileSync(resolve(root, p), "utf8");
const rpcs = read("supabase/migrations/20261216170000_public_booking_rpcs.sql");
const staff = read("supabase/migrations/20261216171000_staff_rpcs_bound_to_login.sql");
const close = read("supabase/migrations/20261216172000_close_public_table_reads.sql");

const PRIVATE_TABLES = /from\(\s*["'](bookings|booking_staff_assignments|booking_cleaning_reports|staff_members)["']/;

function sources(dir: string): string[] {
  return readdirSync(resolve(root, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(resolve(root, path)).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

describe("the public site never reads private tables", () => {
  it("booking flow, calendar and confirmation page go through functions", () => {
    const publicFiles = [
      "src/hooks/useBookedDates.ts",
      "src/hooks/useCreateBooking.ts",
      ...sources("src/components/booking"),
      ...sources("src/components/home"),
      ...readdirSync(resolve(root, "src/pages")).filter((f) => /\.tsx$/.test(f) && !/\.test\./.test(f)).map((f) => `src/pages/${f}`),
    ];
    expect(publicFiles.length).toBeGreaterThan(20);
    expect(publicFiles.filter((f) => PRIVATE_TABLES.test(read(f)))).toEqual([]);
  });
});

describe("public booking functions", () => {
  it("the browser cannot choose status, payment, origin or ids", () => {
    const allowed = rpcs.slice(rpcs.indexOf("v_allowed constant"), rpcs.indexOf("v_chars constant"));
    for (const col of ["id", "status", "payment_status", "lifecycle_status", "booking_origin", "policy_id",
      "reservation_number", "stripe_session_id", "deposit_paid_at", "balance_paid_at", "deposit_total_charged",
      "internal_notes", "slot_hold_until", "created_at", "lead_source", "pre_event_ready"]) {
      expect(allowed).not.toContain(`'${col}'`);
    }
  });

  it("every column the booking form sends is accepted", () => {
    const hook = read("src/hooks/useCreateBooking.ts");
    const body = hook.slice(hook.indexOf("const bookingFields = {"), hook.indexOf('"create_public_booking"'));
    const keys = [...body.matchAll(/^ {8}([a-z_]+):/gm)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(40);
    expect(keys.filter((k) => !rpcs.includes(`'${k}'`))).toEqual([]);
  });

  it("a field the table lacks is an error, never dropped (SMS consent)", () => {
    expect(rpcs).toMatch(/RAISE EXCEPTION 'Booking field % is not available yet'/);
  });

  it("busy times carry no guest data", () => {
    expect(rpcs).toMatch(/RETURNS TABLE \(event_date date, booking_type text, start_time time, end_time time\)/);
  });

  it("confirmation returns the Stripe session only to who already has it", () => {
    expect(rpcs).toMatch(/CASE WHEN b\.stripe_session_id = p_session_id THEN b\.stripe_session_id END/);
    expect(rpcs).not.toMatch(/'(phone|signature|full_name)', b\./);
  });
});

describe("staff functions belong to the signed-in account", () => {
  it("all nine check the caller and lose anon access", () => {
    for (const fn of ["staff_get_paid_addons", "staff_get_standalone_cleaning_report", "staff_mark_bar_contacted",
      "staff_respond_to_assignment", "staff_submit_cleaning_report", "staff_submit_standalone_cleaning_report",
      "staff_unassign_self", "get_payroll_by_staff", "get_staff_payroll_line_items"]) {
      expect(staff).toContain(`public.${fn}(`);
    }
    expect(staff).toMatch(/sm\.id = p_staff_id AND sm\.user_id = auth\.uid\(\) AND sm\.is_active/);
    expect(staff).toMatch(/REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon/);
  });
});

describe("closing migration", () => {
  it("refuses to run before the functions exist, and creates no new anon policy", () => {
    expect(close).toMatch(/Apply 20261216170000 and 20261216171000 first/);
    expect(close).not.toMatch(/CREATE POLICY/);
    expect(close).not.toMatch(/Admin and staff/);
  });
});
