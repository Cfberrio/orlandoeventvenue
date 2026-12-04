import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ACH_FEE_CAP_CENTS,
  ACH_FEE_PCT,
  defaultMethodForMode,
  feeForMethod,
  invoiceWebhookAction,
  methodsForMode,
  preflight,
  resolvePayMethod,
  sessionDecisionForMethod,
  sessionPayMethod,
  type PayInvoiceRow,
} from "../_shared/invoice-pay";
import { refuseAction } from "../_shared/invoice-actions";
import * as front from "../../../src/lib/invoicePaymentMethod";

// Card or ACH for lease invoices (ClickUp 1dfqjx6y59h, Luis 2026-12-04).

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const NOW = Date.parse("2026-12-04T20:00:00Z");
const openSession = (types: string[]) => ({
  status: "open",
  payment_status: "unpaid",
  expires_at: Math.floor(NOW / 1000) + 3600,
  url: "https://checkout.stripe.com/c/pay/cs_live_x",
  payment_method_types: types,
});

describe("which method a visit charges", () => {
  it("card / ach invoices always use their own method, whatever the request says", () => {
    expect(resolvePayMethod("card", "us_bank_account")).toBe("card");
    expect(resolvePayMethod("card", "ach")).toBe("card");
    expect(resolvePayMethod(null, undefined)).toBe("card"); // every invoice before this change
    expect(resolvePayMethod("ach", "card")).toBe("us_bank_account");
    expect(resolvePayMethod("garbage", "ach")).toBe("card");
  });

  it("choice invoices wait for the payer, then honour card or ACH only", () => {
    expect(resolvePayMethod("choice", undefined)).toBeNull();
    expect(resolvePayMethod("choice", "paypal")).toBeNull();
    expect(resolvePayMethod("choice", "ach")).toBe("us_bank_account");
    expect(resolvePayMethod("choice", "us_bank_account")).toBe("us_bank_account");
    expect(resolvePayMethod("choice", "card")).toBe("card");
    expect(methodsForMode("choice")).toEqual(["card", "us_bank_account"]);
    expect(defaultMethodForMode("choice")).toBe("card");
    expect(defaultMethodForMode("ach")).toBe("us_bank_account");
  });
});

describe("fee matches the method actually used", () => {
  it("FCG lease $1,000: card $37.50 (3.75%), ACH $5 (0.8% capped)", () => {
    expect(feeForMethod("card", 100000, 3.75).feeCents).toBe(3750);
    const ach = feeForMethod("us_bank_account", 100000, 3.75);
    expect(ach.feeCents).toBe(ACH_FEE_CAP_CENTS);
    expect(ach.feePct).toBe(ACH_FEE_PCT);
    expect(ach.label).toBe("Bank Transfer Fee (0.8%, max $5)");
    expect(ach.label).not.toMatch(/Processing Fee/);
  });

  it("ACH under the cap is 0.8%, never the card %", () => {
    expect(feeForMethod("us_bank_account", 20000, 3.75).feeCents).toBe(160); // $200 → $1.60
    expect(feeForMethod("us_bank_account", 62500, 3.75).feeCents).toBe(500); // $625 → exactly $5
  });

  it("admin preview (src/lib) computes the same numbers as the edge function", () => {
    expect(front.ACH_FEE_PCT).toBe(ACH_FEE_PCT);
    expect(front.ACH_FEE_CAP * 100).toBe(ACH_FEE_CAP_CENTS);
    for (const amt of [1, 200, 625, 1000, 1234.56]) {
      expect(Math.round(front.achFee(amt) * 100)).toBe(feeForMethod("us_bank_account", Math.round(amt * 100), 3.75).feeCents);
    }
  });
});

describe("reusing an open checkout", () => {
  it("reuses only a session for the same method", () => {
    expect(sessionDecisionForMethod(openSession(["card"]), "card", NOW)).toBe("reuse");
    expect(sessionDecisionForMethod(openSession(["card"]), "us_bank_account", NOW)).toBe("expire_then_new");
    expect(sessionDecisionForMethod(openSession(["us_bank_account"]), "card", NOW)).toBe("expire_then_new");
    expect(sessionDecisionForMethod(openSession(["card", "us_bank_account"]), "card", NOW)).toBe("expire_then_new");
    expect(sessionDecisionForMethod(null, "card", NOW)).toBe("new");
    expect(sessionPayMethod(["us_bank_account"])).toBe("us_bank_account");
  });
});

describe("paid means confirmed", () => {
  it("card completed = paid; ACH completed = processing; only async success = paid", () => {
    expect(invoiceWebhookAction("checkout.session.completed", "paid")).toBe("mark_paid");
    expect(invoiceWebhookAction("checkout.session.completed", "unpaid")).toBe("mark_processing");
    expect(invoiceWebhookAction("checkout.session.async_payment_succeeded", "paid")).toBe("mark_paid");
    expect(invoiceWebhookAction("checkout.session.async_payment_failed", "unpaid")).toBe("mark_failed");
    expect(invoiceWebhookAction("checkout.session.expired", null)).toBe("ignore");
  });

  it("the pay page answers processing for an ACH in flight (no second payment)", () => {
    const row: PayInvoiceRow = {
      payment_status: "processing",
      paid_at: null,
      payment_url: "https://orlandoeventvenue.org/pay/INV-ABC123",
      stripe_session_id: "cs_live_1",
      recurring_template_only: false,
      admin_action_claimed_at: null,
    };
    expect(preflight(row, NOW)).toEqual({ kind: "stop", state: "processing" });
  });

  it("void / mark paid / resend are refused while ACH is processing", () => {
    for (const action of ["void", "mark_paid", "resend"] as const) {
      expect(
        refuseAction(
          { payment_status: "processing", paid_at: null },
          { action, kind: "invoice", reason: "x", method: "cash", reference: "r" },
        ),
      ).toMatch(/ACH/);
    }
  });
});

describe("wiring", () => {
  const wh = read("supabase/functions/stripe-webhook/index.ts");
  const pay = read("supabase/functions/pay-invoice/index.ts");
  const checkout = read("supabase/functions/_shared/invoice-checkout.ts");
  const create = read("supabase/functions/create-invoice/index.ts");
  const manage = read("supabase/functions/manage-invoice/index.ts");
  const recurring = read("supabase/functions/process-recurring-invoices/index.ts");
  const migration = read("supabase/migrations/20261204160000_invoice_card_or_ach.sql");

  it("webhook routes invoice events (incl. async ACH) before the booking path", () => {
    expect(wh).toContain('"checkout.session.async_payment_succeeded"');
    expect(wh).toContain('"checkout.session.async_payment_failed"');
    const dispatch = wh.indexOf("if (isStandaloneInvoiceEvent(event))");
    expect(dispatch).toBeGreaterThan(0);
    expect(dispatch).toBeLessThan(wh.indexOf('if (event.type === "checkout.session.completed") {'));
  });

  it("receipts go out only after a conditional paid update", () => {
    const fn = wh.slice(wh.indexOf("async function handleStandaloneInvoiceEvent"));
    const processing = fn.slice(fn.indexOf('if (action === "mark_processing")'), fn.indexOf('if (action === "mark_failed")'));
    expect(processing).not.toContain("sendStandaloneInvoicePaidEmails");
    expect(processing).toContain('payment_status: "processing"');
    expect(processing).toContain('.in("payment_status", ["pending", "expired"])');
    const paid = fn.slice(fn.indexOf("// mark_paid"));
    expect(paid.indexOf('.is("paid_at", null)')).toBeLessThan(paid.indexOf("sendStandaloneInvoicePaidEmails("));
    expect(paid).toContain("if (!paidRows?.length)");
  });

  it("an ACH failure reopens the invoice only if it is processing on that payment", () => {
    const fn = wh.slice(wh.indexOf('if (action === "mark_failed")'));
    expect(fn).toContain('payment_status: "pending"');
    expect(fn).toContain('.eq("payment_status", "processing")');
    expect(fn).toContain('failQuery.eq("stripe_payment_intent_id", paymentIntentId)');
    expect(fn).toContain("ACH payment FAILED");
  });

  it("each checkout accepts exactly one method, with the split on the intent", () => {
    expect(checkout).toContain("payment_method_types: [method]");
    expect(checkout).not.toContain('payment_method_types: ["card"]');
    expect(checkout).toMatch(/payment_intent_data: \{[\s\S]*metadata,[\s\S]*transfer_data/);
    expect(checkout).toContain("feeForMethod(method, invoiceAmountCents, cardFeePct)");
  });

  it("pay-invoice resolves the method before touching Stripe, and keeps the emailed card %", () => {
    expect(pay.indexOf("resolvePayMethod(")).toBeLessThan(pay.indexOf("new Stripe("));
    expect(pay).toContain('reply("choose"');
    expect(pay).toContain("storedCardFeePct(invoice!)");
    expect(pay).toContain("p_card_fee_pct: cardFeePct");
  });

  it("create-invoice sends with the invoice's method and stores the card %", () => {
    expect(create).toContain("defaultMethodForMode(mode)");
    expect(create).toContain("p_card_fee_pct: cardFeePct");
  });

  it("manage-invoice cannot claim a processing invoice; recurring children inherit the method", () => {
    expect(manage).toContain('"(paid,void,processing)"');
    expect(recurring).toContain("payment_method_mode: parent.payment_method_mode");
  });

  it("migration is additive, defaults to card, keeps RPCs service-role only", () => {
    expect(migration).toContain("payment_method_mode text NOT NULL DEFAULT 'card'");
    expect(migration).toContain("CHECK (payment_method_mode IN ('card', 'ach', 'choice'))");
    expect(migration).toMatch(/p_card_fee_pct numeric DEFAULT NULL/);
    expect(migration).toContain("TO service_role;");
    expect(migration).not.toMatch(/TO [^;]*authenticated/);
  });
});

describe("payments-auditor fixes (deploy order, ordering, duplicates)", () => {
  const wh = read("supabase/functions/stripe-webhook/index.ts");
  const pay = read("supabase/functions/pay-invoice/index.ts");
  const create = read("supabase/functions/create-invoice/index.ts");

  it("ACH stays off (card only) until INVOICE_ACH_ENABLED=true", async () => {
    const { effectiveMode } = await import("../_shared/invoice-pay");
    expect(effectiveMode("ach", false)).toBe("card");
    expect(effectiveMode("choice", false)).toBe("card");
    expect(effectiveMode("ach", true)).toBe("ach");
    for (const src of [pay, create]) {
      expect(src).toContain('effectiveMode(');
      expect(src).toContain('Deno.env.get("INVOICE_ACH_ENABLED") === "true"');
    }
  });

  it("payment_intent.succeeded (already subscribed) is a paid fallback", () => {
    expect(invoiceWebhookAction("payment_intent.succeeded", null)).toBe("mark_paid");
    expect(wh).toContain('"payment_intent.succeeded",\n]);');
  });

  it("a late completed event checks the intent before parking the invoice in processing", () => {
    const fn = wh.slice(wh.indexOf("async function handleStandaloneInvoiceEvent"));
    const check = fn.indexOf('if (action === "mark_processing" && paymentIntentId)');
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(fn.indexOf('.from("stripe_event_log")'));
    expect(fn).toContain('if (piStatus === "succeeded") action = "mark_paid"');
  });

  it("stale invoice claims are released like booking claims", () => {
    const fn = wh.slice(wh.indexOf("async function handleStandaloneInvoiceEvent"));
    expect(fn).toContain("Date.now() - claimedAt > STALE_CLAIM_MS");
    expect(fn).toContain("[STALE_CLAIM_RELEASED]");
  });

  it("a second payment on a paid invoice alerts the office", () => {
    expect(wh).toContain("DUPLICATE payment on ${inv.invoice_number}: refund needed");
    expect(wh.match(/await alertIfSecondPayment\(/g)?.length).toBe(2);
  });
});
