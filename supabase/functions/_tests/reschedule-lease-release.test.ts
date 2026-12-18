import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SQL = readFileSync("supabase/migrations/20261218230000_reschedule_releases_lease_hours.sql", "utf8");
const FN = readFileSync("supabase/functions/reschedule-booking/index.ts", "utf8");

describe("reschedule that frees lease hours", () => {
  it("is service-role only and called after the admin check", () => {
    expect(SQL).toMatch(/REVOKE ALL ON FUNCTION public\.reschedule_booking_releasing_lease\([^)]*\) FROM PUBLIC, anon, authenticated;/);
    expect(FN.indexOf('error: "admin_required"')).toBeLessThan(FN.indexOf('"reschedule_booking_releasing_lease"'));
  });
  it("frees only regular lease hours", () => {
    for (const rule of [
      "ab.lease_tenant_id IS NOT NULL", "ab.booking_id IS NULL",
      "ab.lease_social_request_id IS NULL", "ab.lease_hours_request_id IS NULL",
    ]) expect(SQL).toContain(rule);
  });
  it("rolls the release back when the booking cannot move", () => {
    expect(SQL.indexOf("DELETE FROM public.availability_blocks")).toBeLessThan(SQL.indexOf("v_result := public.reschedule_booking("));
    expect(SQL).toMatch(/USING ERRCODE = 'OEV01'/);
    expect(SQL).toMatch(/EXCEPTION WHEN SQLSTATE 'OEV01' THEN\s+RETURN v_result;/);
  });
  it("keeps the freed rows so Leases can put them back", () => {
    expect(SQL).toMatch(/'OEV office', 'approved', v_snapshot/);
  });
});
