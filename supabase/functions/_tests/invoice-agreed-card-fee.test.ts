// Agreed card fee: X% credit, debit free (ClickUp 1dfqjx71jf7, D&R lease 6.9).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  agreedCardFeePct,
  cardKindMismatch,
  choiceCardKind,
  choiceMethod,
  choicesForInvoice,
  feeForCheckout,
  resolvePayChoice,
  sessionDecisionForMethod,
} from "../_shared/invoice-pay";

const read = (p: string) => readFileSync(p, "utf8");
const NOW = Date.parse("2026-12-25T20:05:00Z");
const open = (types: string[], card_kind: string | null = null) => ({
  status: "open", payment_status: "unpaid", url: "https://checkout.stripe.com/x",
  expires_at: NOW / 1000 + 3600, payment_method_types: types, card_kind,
});
const total = (choice: "card" | "debit" | "us_bank_account", pct: number | null, stored = 3.75) => {
  const fee = feeForCheckout(choiceMethod(choice), 120000, pct ?? stored, choiceCardKind(choice, pct));
  return (120000 + fee.feeCents) / 100;
};

describe("D&R rent, $1,200", () => {
  it("credit $1,236, debit $1,200, bank transfer $1,212", () => {
    expect(total("card", 3)).toBe(1236);
    expect(total("debit", 3)).toBe(1200);
    expect(total("us_bank_account", 3)).toBe(1212);
  });
  it("invoices without an agreed fee are unchanged ($1,245 by card)", () => {
    expect(total("card", null)).toBe(1245);
    expect(choicesForInvoice("choice", null)).toEqual(["card", "us_bank_account"]);
    expect(choicesForInvoice("card", null)).toEqual(["card"]);
  });
});

describe("what the payer can pick", () => {
  it("offers debit only with an agreed fee and card allowed", () => {
    expect(choicesForInvoice("choice", 3)).toEqual(["card", "debit", "us_bank_account"]);
    expect(choicesForInvoice("card", 3)).toEqual(["card", "debit"]);
    expect(choicesForInvoice("ach", 3)).toEqual(["us_bank_account"]);
  });
  it("must pick first, and a crafted debit never makes a normal invoice free", () => {
    expect(resolvePayChoice("choice", 3, undefined)).toBeNull();
    expect(resolvePayChoice("card", 3, undefined)).toBeNull();
    expect(resolvePayChoice("choice", 3, "debit")).toBe("debit");
    expect(resolvePayChoice("card", null, "debit")).toBe("card");
    expect(resolvePayChoice("choice", null, "debit")).toBeNull();
    expect(resolvePayChoice("ach", 3, "debit")).toBe("us_bank_account");
  });
  it("0% agreed is an agreement; empty or invalid is not", () => {
    expect(agreedCardFeePct(0)).toBe(0);
    expect(agreedCardFeePct("3")).toBe(3);
    for (const v of [null, undefined, "", "x", -1]) expect(agreedCardFeePct(v)).toBeNull();
  });
});

describe("sessions", () => {
  it("never reuses a credit session for debit or the reverse", () => {
    expect(sessionDecisionForMethod(open(["card"], "credit"), "card", NOW, "credit")).toBe("reuse");
    expect(sessionDecisionForMethod(open(["card"], "credit"), "card", NOW, "debit")).toBe("expire_then_new");
    expect(sessionDecisionForMethod(open(["card"], "debit"), "card", NOW, "credit")).toBe("expire_then_new");
    expect(sessionDecisionForMethod(open(["card"]), "card", NOW, "debit")).toBe("expire_then_new");
    expect(sessionDecisionForMethod(open(["card"]), "card", NOW)).toBe("reuse");
  });
});

describe("card used vs card picked", () => {
  it("flags both directions and nothing else", () => {
    expect(cardKindMismatch("debit", "credit")).toBe("credit_paid_as_debit");
    expect(cardKindMismatch("credit", "debit")).toBe("debit_paid_as_credit");
    expect(cardKindMismatch("credit", "prepaid")).toBe("debit_paid_as_credit");
    expect(cardKindMismatch("credit", "credit")).toBeNull();
    expect(cardKindMismatch("debit", "debit")).toBeNull();
    expect(cardKindMismatch("credit", "unknown")).toBeNull();
    expect(cardKindMismatch(undefined, "credit")).toBeNull();
  });
});

describe("wiring", () => {
  const pay = read("supabase/functions/pay-invoice/index.ts");
  const create = read("supabase/functions/create-invoice/index.ts");
  const wh = read("supabase/functions/stripe-webhook/index.ts");
  const checkout = read("supabase/functions/_shared/invoice-checkout.ts");
  const sql = read("supabase/migrations/20261223220000_agreed_card_fee_debit_free.sql");

  it("pay, email and webhook all use the agreed fee", () => {
    expect(pay).toContain("agreed_card_fee_pct, payment_method_mode");
    expect(create).toContain("agreedPct ?? undefined, method, choiceCardKind(method, agreedPct)");
    expect(create).toContain("Total by debit card (no fee)");
    expect(checkout).toContain("card_kind: cardKind");
    expect(wh).toContain("? Number(obj.metadata.fee_pct)");
    expect(wh).toContain("with reverse transfer so the 20% split of it");
    expect(wh.indexOf("await alertIfWrongCardKind(")).toBeGreaterThan(wh.indexOf("const receiptError = await"));
  });
  it("the tenant's fee reaches every new invoice; only D&R is set", () => {
    // Must run after invoices_rent_from_lease, which can set lease_tenant_id.
    expect(sql).toMatch(/CREATE TRIGGER invoices_zz_agreed_card_fee BEFORE INSERT ON public\.invoices/);
    expect(sql.match(/UPDATE public\.lease_tenants/g)).toHaveLength(1);
    expect(sql).toContain("recurring_template_only AND paid_at IS NULL");
  });
});
