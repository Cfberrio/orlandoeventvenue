import { describe, expect, it } from "vitest";
import migrationSql from "../../supabase/migrations/20261130180000_staff_booking_rpcs.sql?raw";
import { mergeStaffServices, STAFF_FORBIDDEN_BOOKING_COLUMNS, type StaffPaidAddon } from "./staffBooking";
import { higherPackage, packageIncludes, PRODUCTION_PACKAGES } from "./packageCatalog";

const sql = migrationSql
  .split("\n")
  .filter((line) => !line.trim().startsWith("--"))
  .join("\n");

function functionBody(name: string): string {
  const start = sql.indexOf(`FUNCTION public.${name}(`);
  expect(start, `${name} missing from migration`).toBeGreaterThanOrEqual(0);
  const end = sql.indexOf("$$;", sql.indexOf("AS $$", start));
  return sql.slice(start, end);
}

describe("staff booking RPC contract (no money)", () => {
  it("get_staff_bookings returns no forbidden column", () => {
    const body = functionBody("get_staff_bookings");
    const table = body.slice(body.indexOf("RETURNS TABLE ("), body.indexOf("LANGUAGE"));
    const columns = [...table.matchAll(/^\s+([a-z_]+)\s+[a-z]/gm)].map((m) => m[1]);
    expect(columns.length).toBeGreaterThan(10);
    for (const col of columns) expect(STAFF_FORBIDDEN_BOOKING_COLUMNS).not.toContain(col);
  });

  it("get_staff_booking_detail returns no forbidden key", () => {
    const body = functionBody("get_staff_booking_detail");
    const keys = [...body.matchAll(/'([a-z_]+)',/g)].map((m) => m[1]);
    expect(keys).toContain("phone");
    expect(keys).toContain("paid_addons");
    for (const key of keys) expect(STAFF_FORBIDDEN_BOOKING_COLUMNS).not.toContain(key);
  });

  it("never reads a forbidden column anywhere (values, not just output names)", () => {
    // The only allowed use of a forbidden column: filtering paid add-ons.
    const scanned = sql.replace("i.payment_status = 'paid'", "");
    const refs = [...scanned.matchAll(/\b(?:b|i|m|a|t|sm|v_assignment)\.([a-z_]+)/g)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(50);
    for (const col of refs) expect(STAFF_FORBIDDEN_BOOKING_COLUMNS, `reads ${col}`).not.toContain(col);
  });

  it("never serializes whole rows", () => {
    expect(sql).not.toMatch(/\b(?:to_jsonb?|row_to_json|json_agg)\s*\(/i);
    expect(sql).not.toMatch(/jsonb_agg\(\s*\w+\s*\)/i);
    expect(sql).not.toMatch(/\b(?:b|i|sm)\.\*/);
  });

  it("drops cancelled bookings in both RPCs", () => {
    for (const name of ["get_staff_bookings", "get_staff_booking_detail"]) {
      const body = functionBody(name);
      expect(body).toContain("b.lifecycle_status <> 'cancelled'");
      expect(body).toContain("b.status::text <> 'cancelled'");
    }
  });

  it("resolves the caller from auth.uid(), with no staff id parameter", () => {
    expect(functionBody("get_staff_bookings")).toContain("auth.uid()");
    expect(functionBody("get_staff_booking_detail")).toContain("auth.uid()");
    expect(sql).not.toMatch(/p_staff_id/);
  });

  it("is not callable by anon", () => {
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.get_staff_bookings\(date, date\) FROM PUBLIC, anon;/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.get_staff_booking_detail\(uuid\) FROM PUBLIC, anon;/);
  });
});

describe("package catalog", () => {
  it("keeps the public site bullets", () => {
    expect(PRODUCTION_PACKAGES.map((p) => p.key)).toEqual(["basic", "led", "workshop"]);
    expect(PRODUCTION_PACKAGES[0].features).toEqual(["AV System", "Microphones", "Speakers", "Projectors", "Tech Assistant"]);
  });

  it("higher tiers include the lower ones", () => {
    expect(packageIncludes("basic")).toHaveLength(5);
    expect(packageIncludes("led")).toEqual([...packageIncludes("basic"), "Stage LED Wall Screen (presentations, immersive environments)"]);
    expect(packageIncludes("workshop")).toContain("Microphones");
    expect(packageIncludes("workshop")).toContain("Streaming Tech");
    expect(packageIncludes("none")).toEqual([]);
  });

  it("higherPackage ignores none and unknown values", () => {
    expect(higherPackage("none", null)).toBeNull();
    expect(higherPackage("basic", "led")).toBe("led");
    expect(higherPackage("workshop", "basic")).toBe("workshop");
    expect(higherPackage("bogus", "basic")).toBe("basic");
  });
});

describe("mergeStaffServices", () => {
  const base = {
    package: "none",
    package_start_time: null,
    package_end_time: null,
    setup_breakdown: false,
    tablecloths: false,
    tablecloth_quantity: 0,
    bar_package: "none",
    bar_package_label: null,
    bar_guest_count: null,
  };
  const addon = (over: Partial<StaffPaidAddon>): StaffPaidAddon => ({
    package: "none", package_start_time: null, package_end_time: null, setup_breakdown: false,
    tablecloths: false, tablecloth_quantity: 0, bar_package: "none", bar_package_label: null,
    bar_guest_count: null, paid_at: "2026-11-01T00:00:00Z", ...over,
  });

  it("booking with nothing booked", () => {
    expect(mergeStaffServices(base)).toEqual({ package: null, setupBreakdown: false, tablecloths: 0, bar: null });
  });

  it("package bought later by add-on invoice shows up", () => {
    const s = mergeStaffServices(base, [addon({ package: "basic", package_start_time: "18:00", package_end_time: "22:00" })]);
    expect(s.package?.key).toBe("basic");
    expect(s.package?.includes).toContain("Projectors");
    expect(s.package?.windows).toEqual([{ key: "basic", start: "18:00", end: "22:00" }]);
  });

  it("keeps the higher tier and every purchased window", () => {
    const s = mergeStaffServices(
      { ...base, package: "led", package_start_time: "17:00:00", package_end_time: "19:00:00" },
      [addon({ package: "basic", package_start_time: "19:00", package_end_time: "21:00" })],
    );
    expect(s.package?.key).toBe("led");
    expect(s.package?.windows).toEqual([
      { key: "led", start: "17:00:00", end: "19:00:00" },
      { key: "basic", start: "19:00", end: "21:00" },
    ]);
  });

  it("same-tier add-on extends the hours instead of being dropped", () => {
    const s = mergeStaffServices(
      { ...base, package: "basic", package_start_time: "18:00:00", package_end_time: "20:00:00" },
      [addon({ package: "basic", package_start_time: "20:00", package_end_time: "22:00" })],
    );
    expect(s.package?.windows).toHaveLength(2);
  });

  it("adds tablecloths, setup and bar from add-ons", () => {
    const s = mergeStaffServices(
      { ...base, tablecloths: true, tablecloth_quantity: 4 },
      [addon({ tablecloths: true, tablecloth_quantity: 2, setup_breakdown: true, bar_package: "essential_bar", bar_package_label: "Essential Bar", bar_guest_count: 40 })],
    );
    expect(s.tablecloths).toBe(6);
    expect(s.setupBreakdown).toBe(true);
    expect(s.bar).toEqual({ label: "Essential Bar", guests: 40 });
  });

  it("ignores tablecloth quantity when tablecloths is off", () => {
    expect(mergeStaffServices({ ...base, tablecloths: false, tablecloth_quantity: 9 }).tablecloths).toBe(0);
  });
});
