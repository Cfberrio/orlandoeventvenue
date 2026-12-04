import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// ClickUp 1dfqjx6y5nt (2026-12-04): staff read Cleaning / Bartender, the DB keeps
// "Custodial" / "Bar Vendor". Applied to production 2026-12-04 and checked
// byte-for-byte against the live function (only the three label expressions differ).
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const mig = read("supabase/migrations/20261204210000_staff_role_labels_in_readiness.sql");

describe("readiness messages print the role label", () => {
  it("pending and declined names use _staff_role_key, not the stored role", () => {
    expect(mig).not.toMatch(/' \(' \|\| [ax]\.assignment_role \|\| '\)'/);
    expect(mig.match(/initcap\(public\._staff_role_key\(a\.assignment_role, a\.assignment_type\)\)/g)).toHaveLength(2);
    expect(mig.match(/initcap\(public\._staff_role_key\(x\.assignment_role, x\.assignment_type\)\)/g)).toHaveLength(1);
  });

  it("the rule itself is unchanged", () => {
    expect(mig).toMatch(/AND COALESCE\(a\.assignment_type, ''\) <> 'bar_service';/);
    expect(mig).toMatch(/WHERE NOT EXISTS \(SELECT 1 FROM a WHERE a\.role_key = r\.role_key AND a\.resp = 'accepted'\)/);
    expect(mig).toMatch(/WHEN cardinality\(v_roles\) > 0 THEN 'roles'\s+ELSE 'legacy' END/);
  });
});

describe("reschedule email names the role", () => {
  const fn = read("supabase/functions/reschedule-booking/index.ts");
  it("sends the label, so a Bar Vendor never switches to the bar-service template", () => {
    expect(fn).toMatch(/staffRole: staffRoleLabel\(a\.assignment_role, a\.assignment_type\)/);
    expect(fn).toMatch(/select\("id, assignment_role, assignment_type, response_status/);
  });
});

describe("Booking detail Staff tab wiring", () => {
  const src = read("src/pages/admin/BookingDetail.tsx");

  it("builds the dropdown from ASSIGNMENT_ROLE_OPTIONS, no hardcoded list", () => {
    expect(src).not.toMatch(/const assignmentRoles = \[/);
    expect(src).toMatch(/ASSIGNMENT_ROLE_OPTIONS\.map\(\(role\) => \(\s*<SelectItem key=\{role\.key\} value=\{role\.value\}>\s*\{role\.label\}/);
  });

  it("cleaning and assistant fields follow the role picked, not the person's staff type", () => {
    expect(src).not.toMatch(/selectedStaff(Member)?\?\.role === 'Custodial'/);
    expect(src).not.toMatch(/selectedStaff(Member)?\?\.role === 'Assistant'/);
    expect(src).toMatch(/const isCustodialRole = newAssignmentRole === ASSIGNMENT_ROLE_VALUE\.cleaning;/);
    expect(src).toMatch(/assignment_type: assignmentTypeFor\(newAssignmentRole\)/);
  });

  it("a booking with bar service sends the bartender to the Bar Service card", () => {
    expect(src).toMatch(/if \(isBartenderRole && hasBarPackage\) \{/);
  });

  it("staff portal shows the bar-service card only for bar_service rows", () => {
    expect(read("src/pages/staff/StaffBookingDetail.tsx")).toMatch(/const isBarVendor = booking\?\.assignment_type === "bar_service";/);
    expect(read("src/pages/staff/StaffBookingsList.tsx")).toMatch(/const isBarVendor = booking\.assignment_type === "bar_service";/);
  });
});
