import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import {
  addonFee,
  addonReceiptLines,
  addonReceiptRows,
  addonReceiptSubject,
  feeLabel,
} from "../_shared/addon-receipt";

/**
 * Add-on invoices are paid in full on top of a booking (1dfqjx70rt5, Dec 2026).
 * They used to send the office "Payment Received (Deposit (50%))" and the
 * customer no receipt at all, while the confirmation page promised one.
 */
describe("add-on receipt lines", () => {
  it("uses the stored charged lines (Kenneithia OEV-LYMQLC, LED $396 + 3.75%)", () => {
    const lines = addonReceiptLines([{ label: "LED Package", amount: 396 }], [], 396);
    expect(lines).toEqual([{ label: "LED Package", amount: 396 }]);
    const fee = addonFee(lines, 410.85, 14.85);
    expect(addonReceiptRows(lines, fee, 3.75, 410.85)).toEqual([
      ["LED Package", "$396.00"],
      ["Processing Fee (3.75%)", "$14.85"],
      ["Total Paid", "$410.85"],
    ]);
  });

  it("falls back to revenue rows for old links and drops the internal suffix", () => {
    const lines = addonReceiptLines(null, [
      { description: "LED Production Package (Add-on, paid in full)", amount: 396 },
      { description: "Tablecloth Rental x10 (Add-on, paid in full)", amount: 75 },
    ], 471);
    expect(lines.map((l) => l.label)).toEqual(["LED Production Package", "Tablecloth Rental x10"]);
  });

  it("never returns an empty receipt", () => {
    expect(addonReceiptLines([], [], 120)).toEqual([{ label: "Additional services", amount: 120 }]);
  });

  it("derives the fee from what Stripe charged when it is not stored", () => {
    expect(addonFee([{ label: "x", amount: 396 }], 410.85, null)).toBe(14.85);
    expect(addonFee([{ label: "x", amount: 396 }], 396, undefined)).toBe(0);
  });

  it("only shows a % that is known", () => {
    expect(feeLabel(3.75)).toBe("Processing Fee (3.75%)");
    expect(feeLabel(null)).toBe("Processing Fee");
  });

  it("names the add-on in the subject, never a deposit", () => {
    expect(addonReceiptSubject("OEV-LYMQLC")).toBe(
      "Payment Confirmation: Additional Services for OEV-LYMQLC | Orlando Event Venue",
    );
  });
});

describe("stripe-webhook add-on branch", () => {
  const src = readFileSync("supabase/functions/stripe-webhook/index.ts", "utf8");
  const branch = src.slice(src.indexOf('event_type: "addon_invoice_paid"'), src.indexOf('if (paymentType === "balance")'));

  it("labels the office email as an add-on, not a deposit", () => {
    expect(branch).toContain('"addon",');
    expect(branch).not.toMatch(/sendInternalPaymentEmail\([\s\S]{0,120}"deposit"/);
  });

  it("sends the customer a receipt and records the result", () => {
    expect(branch).toContain("sendAddonReceiptEmail(");
    expect(branch).toContain('"addon_receipt_failed"');
    expect(branch).toContain('"addon_receipt_sent"');
  });

  it("alerts the office when the booking cannot be read for the receipt", () => {
    expect(branch).toContain('error: "could not read booking for receipt"');
  });

  it("does not hard-code a 3.5% fee in the office email", () => {
    expect(src).not.toContain("Processing Fee (3.5%)");
  });
});
