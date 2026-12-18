import { describe, expect, it } from "vitest";
import {
  allowanceForMonth,
  currentLease,
  isWeekendSocial,
  formatDay,
  invoiceTotals,
  leaseSignedState,
  ordinal,
  orlandoToday,
  parseCcInput,
  signatureSummary,
  type Lease,
  type LeaseDocument,
  type LeaseSigner,
} from "./leases";

const lease = (over: Partial<Lease>): Lease => ({
  id: "l1",
  tenant_id: "t1",
  title: "Lease",
  status: "out_for_signature",
  term_start: "2026-12-01",
  term_end: "2027-11-30",
  monthly_rent: 1000,
  rent_due_day: 1,
  deposit_amount: 1000,
  deposit_held: 0,
  schedule: null,
  extra_hour_rate: 65,
  extra_hour_rate_unapproved: 70,
  included_extra_hours: 5,
  cleaning_minimum: 100,
  terms_notes: null,
  insurance_required: null,
  insurance_received_at: null,
  insurance_expires_at: null,
  ...over,
});

const signer = (over: Partial<LeaseSigner>): LeaseSigner => ({
  id: Math.random().toString(),
  lease_id: "l1",
  name: "Someone",
  role: null,
  party: "tenant",
  email: null,
  sign_link: null,
  signed_at: null,
  notes: null,
  ...over,
});

const doc = (over: Partial<LeaseDocument>): LeaseDocument => ({
  id: "d1",
  tenant_id: "t1",
  lease_id: "l1",
  file_name: "x.pdf",
  storage_path: "t1/x.pdf",
  content_type: "application/pdf",
  size_bytes: 1,
  doc_type: "agreement",
  is_signed: false,
  notes: null,
  uploaded_at: "2026-12-09T17:00:00Z",
  ...over,
});

describe("signatures (each signer tracked on its own)", () => {
  it("counts only tenant-side signers; the venue does not block", () => {
    const s = signatureSummary([
      signer({ name: "Delia", signed_at: "2026-12-10T17:00:00Z" }),
      signer({ name: "Raúl" }),
      signer({ name: "Eric", party: "venue" }),
    ]);
    expect(s).toEqual({ complete: false, signed: 1, total: 2, missing: ["Raúl"] });
  });

  it("a lease with no signers is never complete", () => {
    expect(signatureSummary([]).complete).toBe(false);
  });

  it("stays unsigned until every signer signs, then needs the signed copy", () => {
    const l = lease({});
    const delia = signer({ name: "Delia", signed_at: "2026-12-10T17:00:00Z" });
    const raul = signer({ name: "Raúl" });
    expect(leaseSignedState(l, [delia, raul], [])).toBe("unsigned");
    const raulSigned = { ...raul, signed_at: "2026-12-11T17:00:00Z" };
    expect(leaseSignedState(l, [delia, raulSigned], [doc({ is_signed: false })])).toBe("missing_copy");
    expect(leaseSignedState(l, [delia, raulSigned], [doc({ is_signed: true })])).toBe("signed");
  });

  it("a signed copy of another lease does not count", () => {
    const l = lease({});
    const s = [signer({ signed_at: "2026-12-10T17:00:00Z" })];
    expect(leaseSignedState(l, s, [doc({ lease_id: "other", is_signed: true })])).toBe("missing_copy");
  });

  it("a draft reads as draft whatever the signers say", () => {
    expect(leaseSignedState(lease({ status: "draft" }), [], [])).toBe("draft");
  });
});

describe("currentLease", () => {
  const fcg2026 = lease({ id: "a", status: "signed", term_start: "2026-02-23", term_end: "2027-02-22" });
  const fcg2027 = lease({ id: "b", status: "draft", term_start: "2027-03-01", term_end: "2028-02-29" });

  it("picks the lease in force today", () => {
    expect(currentLease([fcg2027, fcg2026], "2026-12-09")?.id).toBe("a");
  });
  it("after the old one ends, picks the next one", () => {
    expect(currentLease([fcg2026, fcg2027], "2027-02-25")?.id).toBe("b");
  });
  it("ended leases only: the latest one", () => {
    const ended = [{ ...fcg2026, status: "ended" as const }];
    expect(currentLease(ended, "2028-06-01")?.id).toBe("a");
  });
  it("none", () => expect(currentLease([], "2026-12-09")).toBeNull());
});

describe("parseCcInput", () => {
  it("splits on commas, semicolons and spaces, lower-cases and drops the main recipient", () => {
    expect(parseCcInput("Raulsmill27@gmail.com; dr.llcdme@gmail.com, maderadelia29@gmail.com", "MaderaDelia29@gmail.com")).toEqual({
      emails: ["raulsmill27@gmail.com", "dr.llcdme@gmail.com"],
      invalid: [],
    });
  });
  it("reports what is not an email", () => {
    expect(parseCcInput("raul@, ok@x.com", "a@b.com")).toEqual({ emails: ["ok@x.com"], invalid: ["raul@"] });
  });
  it("removes duplicates and blanks", () => {
    expect(parseCcInput(" , a@x.com,A@X.com ,", "z@z.com").emails).toEqual(["a@x.com"]);
  });
});

describe("invoiceTotals", () => {
  it("skips void and template-only recurring parents; numeric strings count", () => {
    expect(
      invoiceTotals([
        { amount: "1000.00", payment_status: "paid" },
        { amount: "1000.00", payment_status: "pending" },
        { amount: 500, payment_status: "void" },
        { amount: 300, payment_status: "pending", voided_at: "2026-12-01T00:00:00Z" },
        { amount: 1000, payment_status: "pending", is_recurring: true, recurring_template_only: true },
      ])
    ).toEqual({ paid: 1000, open: 1000 });
  });
});

describe("dates", () => {
  it("formats a day without shifting it", () => {
    expect(formatDay("2026-12-01")).toBe("Dec 1, 2026");
    expect(formatDay(null)).toBe("—");
  });
  it("Orlando day, not UTC day", () => {
    // 2026-12-10 03:00 UTC is still Dec 9 in Orlando.
    expect(orlandoToday(new Date("2026-12-10T03:00:00Z"))).toBe("2026-12-09");
  });
  it("ordinals", () => {
    expect([1, 2, 3, 4, 5, 11, 12, 13, 21, 22, 28].map(ordinal)).toEqual([
      "1st", "2nd", "3rd", "4th", "5th", "11th", "12th", "13th", "21st", "22nd", "28th",
    ]);
  });
});

describe("weekend socials and free hours (1dfqjx70rt4)", () => {
  it("Friday and Saturday only", () => {
    expect(isWeekendSocial("2027-01-08")).toBe(true); // Friday
    expect(isWeekendSocial("2027-01-09")).toBe(true); // Saturday
    expect(isWeekendSocial("2027-01-10")).toBe(false); // Sunday
    expect(isWeekendSocial("2027-01-07")).toBe(false); // Thursday
  });
  it("counts only free-hour rows of that month", () => {
    const rows = [
      { charge_date: "2027-01-04", quantity: 2, allowance: true },
      { charge_date: "2027-01-20", quantity: 1.5, allowance: true },
      { charge_date: "2027-01-20", quantity: 3, allowance: false },
      { charge_date: "2027-02-01", quantity: 4, allowance: true },
    ];
    expect(allowanceForMonth(rows, 5, "2027-01-31")).toEqual({ used: 3.5, left: 1.5, included: 5 });
    expect(allowanceForMonth(rows, 5, "2027-02-10")).toEqual({ used: 4, left: 1, included: 5 });
    expect(allowanceForMonth(rows, null, "2027-01-31").left).toBe(0);
  });
});
