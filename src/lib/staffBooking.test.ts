import { describe, expect, it } from "vitest";
import migrationSql from "../../supabase/migrations/20261130180000_staff_booking_rpcs.sql?raw";
import listMigrationSql from "../../supabase/migrations/20261130233000_staff_bookings_list_fields.sql?raw";
import prepMigrationSql from "../../supabase/migrations/20261202120000_tablecloth_color_prep_checks.sql?raw";
import {
  flattenStaffBookingDetail,
  mergeStaffServices,
  STAFF_FORBIDDEN_BOOKING_COLUMNS,
  toStaffAssignedBooking,
  type StaffBookingDetail,
  type StaffBookingListItem,
  type StaffPaidAddon,
} from "./staffBooking";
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

describe("get_staff_bookings list fields (phase 3b migration)", () => {
  const listSql = listMigrationSql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");

  it("returns no forbidden column and reads none", () => {
    const table = listSql.slice(listSql.indexOf("RETURNS TABLE ("), listSql.indexOf("LANGUAGE"));
    const columns = [...table.matchAll(/^\s+([a-z_]+)\s+[a-z]/gm)].map((m) => m[1]);
    expect(columns).toEqual(expect.arrayContaining(["bar_package", "response_due_at", "customer_contact_due_at"]));
    for (const col of columns) expect(STAFF_FORBIDDEN_BOOKING_COLUMNS).not.toContain(col);
    const refs = [...listSql.matchAll(/\b(?:b|m|a|sm)\.([a-z_]+)/g)].map((m) => m[1]);
    for (const col of refs) expect(STAFF_FORBIDDEN_BOOKING_COLUMNS, `reads ${col}`).not.toContain(col);
    expect(listSql).not.toMatch(/\bb\.\*/);
  });

  it("keeps the caller, cancelled and anon rules", () => {
    expect(listSql).toContain("sm.user_id = auth.uid()");
    expect(listSql).toContain("b.lifecycle_status <> 'cancelled'");
    expect(listSql).toContain("a.response_status IS DISTINCT FROM 'rejected'");
    expect(listSql).toMatch(/REVOKE ALL ON FUNCTION public\.get_staff_bookings\(date, date\) FROM PUBLIC, anon;/);
    expect(listSql).toMatch(/GRANT EXECUTE ON FUNCTION public\.get_staff_bookings\(date, date\) TO authenticated, service_role;/);
    expect(listSql).not.toMatch(/p_staff_id/);
  });
});

describe("RPC → page shapes", () => {
  const listRow: StaffBookingListItem = {
    booking_id: "b-1", reservation_number: "OEV-1", event_date: "2026-12-05", start_time: "18:00:00",
    end_time: "23:00:00", booking_type: "daily", event_type: "birthday", event_type_other: null,
    number_of_guests: 60, full_name: "Ana", company: null, lifecycle_status: "confirmed", package: "basic",
    package_start_time: "18:00:00", package_end_time: "22:00:00", bar_package: "none", bar_package_label: null,
    bar_guest_count: null, bar_customer_contacted: false, bar_client_phone_released: false, assignment_id: "a-1",
    assignment_role: "Production", assignment_type: "production", assignment_status: "assigned",
    response_status: "accepted", response_due_at: null, customer_contact_due_at: null, customer_contacted: null,
    scheduled_date: null, scheduled_start_time: "17:00:00", scheduled_end_time: null,
  };

  it("list row uses the booking id as id", () => {
    const row = toStaffAssignedBooking(listRow);
    expect(row.id).toBe("b-1");
    expect(row.assignment_id).toBe("a-1");
    expect(row.scheduled_start_time).toBe("17:00:00");
  });

  it("detail keeps only listed booking keys (an extra money key is dropped)", () => {
    const detail = {
      booking: {
        id: "b-1", reservation_number: "OEV-1", event_date: "2026-12-05", start_time: null, end_time: null,
        booking_type: "daily", booking_origin: "website", event_type: "birthday", event_type_other: null,
        number_of_guests: 60, lifecycle_status: "confirmed", full_name: "Ana", company: null, email: "a@x.com",
        phone: "1", client_notes: null, internal_notes: null, package: "none", package_start_time: null,
        package_end_time: null, setup_breakdown: false, tablecloths: false, tablecloth_quantity: 0,
        beer_wine_service: false, bar_package: "none", bar_package_label: null, bar_guest_count: null,
        bar_client_phone_released: false, bar_customer_contacted: false, bar_customer_contacted_at: null,
        bar_internal_notes: null, total_amount: 999,
      },
      assignment: {
        id: "a-1", assignment_role: "Production", assignment_type: null, status: "assigned", response_status: "pending",
        scheduled_date: null, scheduled_start_time: null, scheduled_end_time: null, tasks: null,
        customer_contact_due_at: null, customer_contacted: false, customer_contacted_at: null,
      },
      team: [],
      paid_addons: [],
    } as unknown as StaffBookingDetail;
    const view = flattenStaffBookingDetail(detail);
    expect(view).not.toHaveProperty("total_amount");
    expect(view.assignment_response_status).toBe("pending");
    expect(view.assignment_tasks).toEqual([]);
    expect(view.phone).toBe("1");
    for (const key of Object.keys(view)) expect(STAFF_FORBIDDEN_BOOKING_COLUMNS).not.toContain(key);
  });
});

describe("tablecloth/prep migration keeps the staff detail money-free (20261202120000)", () => {
  const prepSql = prepMigrationSql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  const start = prepSql.indexOf("FUNCTION public.get_staff_booking_detail(");
  const body = prepSql.slice(start, prepSql.indexOf("$$;", prepSql.indexOf("AS $$", start)));

  it("redefines get_staff_booking_detail with color, pending add-ons and prep checks", () => {
    expect(start).toBeGreaterThanOrEqual(0);
    const keys = [...body.matchAll(/'([a-z_]+)',/g)].map((m) => m[1]);
    for (const key of ["paid_addons", "pending_addons", "prep_checks", "tablecloth_color", "phone"]) {
      expect(keys).toContain(key);
    }
    for (const key of keys) expect(STAFF_FORBIDDEN_BOOKING_COLUMNS).not.toContain(key);
  });

  it("reads payment_status only to filter paid / pending add-ons", () => {
    const scanned = body.replace("i.payment_status = 'paid'", "").replace("i.payment_status = 'pending'", "");
    const refs = [...scanned.matchAll(/\b(?:b|i|m|a|t|sm|pc|v_assignment)\.([a-z_]+)/g)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(50);
    for (const col of refs) expect(STAFF_FORBIDDEN_BOOKING_COLUMNS, `reads ${col}`).not.toContain(col);
  });

  it("never serializes whole rows", () => {
    expect(prepSql).not.toMatch(/\b(?:to_jsonb?|row_to_json|json_agg)\s*\(/i);
    expect(prepSql).not.toMatch(/jsonb_agg\(\s*\w+\s*\)/i);
    expect(prepSql).not.toMatch(/\b(?:b|i|sm|pc)\.\*/);
  });

  it("only cleaning staff assigned to a live booking can tick prep items", () => {
    const fn = prepSql.slice(prepSql.indexOf("FUNCTION public.staff_set_prep_check("));
    expect(fn).toContain("sm.user_id = auth.uid()");
    expect(fn).toContain("a.assignment_role IN ('Custodial', 'cleaner') OR a.assignment_type = 'cleaning'");
    expect(fn).toContain("a.response_status IS DISTINCT FROM 'rejected'");
    expect(fn).toContain("b.lifecycle_status <> 'cancelled'");
    expect(prepSql).toMatch(/REVOKE ALL ON FUNCTION public\.staff_set_prep_check\(uuid, text, boolean\) FROM PUBLIC, anon;/);
  });
});

describe("get_staff_bookings prep column stays money-free (20261202120000)", () => {
  const prepSql = prepMigrationSql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  const start = prepSql.indexOf("CREATE FUNCTION public.get_staff_bookings(");
  const body = prepSql.slice(start, prepSql.indexOf("$$;", prepSql.indexOf("AS $$", start)));

  it("adds prep as the last column and keeps the grants", () => {
    expect(start).toBeGreaterThanOrEqual(0);
    expect(body).toMatch(/scheduled_end_time time,\s*prep jsonb\s*\)/);
    expect(prepSql).toMatch(/REVOKE ALL ON FUNCTION public\.get_staff_bookings\(date, date\) FROM PUBLIC, anon;/);
    expect(prepSql).toMatch(/GRANT EXECUTE ON FUNCTION public\.get_staff_bookings\(date, date\) TO authenticated, service_role;/);
  });

  it("serializes only service fields", () => {
    const keys = [...body.matchAll(/'([a-z_]+)',/g)].map((m) => m[1]);
    expect(keys).toEqual(expect.arrayContaining(["tablecloth_color", "pending_addons", "prep_checks"]));
    for (const key of keys) expect(STAFF_FORBIDDEN_BOOKING_COLUMNS).not.toContain(key);
    const scanned = body.replace("i.payment_status = 'paid'", "").replace("i.payment_status = 'pending'", "");
    const refs = [...scanned.matchAll(/\b(?:b|i|m|a|sm|pc)\.([a-z_]+)/g)].map((m) => m[1]);
    for (const col of refs) expect(STAFF_FORBIDDEN_BOOKING_COLUMNS, `reads ${col}`).not.toContain(col);
  });
});
