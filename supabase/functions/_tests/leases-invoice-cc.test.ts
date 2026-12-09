import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_INVOICE_CC, normalizeInvoiceCc } from "../_shared/invoice-cc";

// Leases page (ClickUp 1dfqjx6yp68): invoices copy other people at the tenant.
const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");

describe("normalizeInvoiceCc", () => {
  it("cleans the stored list: lower-case, valid only, no duplicates, no main recipient", () => {
    expect(
      normalizeInvoiceCc(
        ["Raulsmill27@gmail.com", "dr.llcdme@gmail.com", "raulsmill27@gmail.com", "maderadelia29@gmail.com", "", "nope", 42],
        "MaderaDelia29@gmail.com"
      )
    ).toEqual(["raulsmill27@gmail.com", "dr.llcdme@gmail.com"]);
  });

  it("rejects header-injection shaped values", () => {
    expect(normalizeInvoiceCc(["a@x.com\r\nBcc: evil@y.com", "b@x.com, c@y.com", "<d@x.com>"], "p@x.com")).toEqual([]);
  });

  it("keeps at most MAX_INVOICE_CC", () => {
    const many = Array.from({ length: 9 }, (_, i) => `u${i}@x.com`);
    expect(normalizeInvoiceCc(many, "p@x.com")).toHaveLength(MAX_INVOICE_CC);
  });

  it("anything that is not an array means no cc", () => {
    expect(normalizeInvoiceCc(null, "p@x.com")).toEqual([]);
    expect(normalizeInvoiceCc("a@x.com", "p@x.com")).toEqual([]);
  });
});

describe("wiring", () => {
  it("create-invoice copies the cc list on the invoice email, read from the row", () => {
    const src = read("create-invoice/index.ts");
    expect(src).toContain('import { normalizeInvoiceCc } from "../_shared/invoice-cc.ts"');
    expect(src).toMatch(/normalizeInvoiceCc\(invoice\.cc_emails, customer_email\)/);
    expect(src).toMatch(/cc: ccEmails/);
  });

  it("each recurring month keeps the tenant and the cc list", () => {
    const src = read("process-recurring-invoices/index.ts");
    expect(src).toMatch(/lease_tenant_id: parent\.lease_tenant_id/);
    expect(src).toMatch(/cc_emails: Array\.isArray\(parent\.cc_emails\)/);
  });

  it("migration: admin-only tables, private bucket, cc capped at 5", () => {
    const sql = read("../migrations/20261209170000_leases.sql");
    expect(sql).toMatch(/'lease-documents', 'lease-documents', false/);
    expect(sql).toMatch(/invoices_cc_emails_max CHECK \(coalesce\(array_length\(cc_emails, 1\), 0\) <= 5\)/);
    expect(sql).toMatch(/REVOKE ALL ON public\.%I FROM anon/);
    expect(sql).not.toMatch(/is_admin_or_staff/);
  });

  it("voiding or deleting an invoice frees its lease charges (no charge stuck as invoiced)", () => {
    const sql = read("../migrations/20261209180000_lease_charges_release.sql");
    expect(sql).toMatch(/AFTER UPDATE OF payment_status, voided_at ON public\.invoices/);
    expect(sql).toMatch(/BEFORE DELETE ON public\.invoices/);
    expect(sql).toMatch(/SET status = 'unbilled', invoice_id = NULL/);
  });
});
