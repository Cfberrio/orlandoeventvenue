import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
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
  it("FCG lease $1,000: card $37.50 (3.75%), ACH $10 (1%, no cap)", () => {
    expect(feeForMethod("card", 100000, 3.75).feeCents).toBe(3750);
    const ach = feeForMethod("us_bank_account", 100000, 3.75);
    expect(ACH_FEE_PCT).toBe(1);
    expect(ach.feeCents).toBe(1000);
    expect(ach.feePct).toBe(ACH_FEE_PCT);
    expect(ach.label).toBe("Bank Transfer Fee (1%)");
    expect(ach.label).not.toMatch(/Processing Fee/);
  });

  it("ACH is 1% at any size, never the card %, never capped", () => {
    expect(feeForMethod("us_bank_account", 500, 3.75).feeCents).toBe(5); // $5 test → $0.05
    expect(feeForMethod("us_bank_account", 20000, 3.75).feeCents).toBe(200); // $200 → $2.00
    expect(feeForMethod("us_bank_account", 250000, 3.75).feeCents).toBe(2500); // $2,500 → $25
  });

  it("the session records its ACH % and the receipt reads it from there", () => {
    const checkout = read("supabase/functions/_shared/invoice-checkout.ts");
    expect(checkout).toMatch(/fee_pct: String\(FEE_PCT\)/);
    const wh = read("supabase/functions/stripe-webhook/index.ts");
    expect(wh).toMatch(/sessionAchFeePct\(obj\.metadata\?\.fee_pct, inv\.processing_fee_pct\)/);
    expect(wh).not.toMatch(/max \$5/);
  });

  it("admin preview (src/lib) computes the same numbers as the edge function", () => {
    expect(front.ACH_FEE_PCT).toBe(ACH_FEE_PCT);
    expect("ACH_FEE_CAP" in front).toBe(false);
    for (const amt of [1, 5, 200, 625, 1000, 1234.56, 2500]) {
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
    expect(checkout).toContain("feeForCheckout(method, invoiceAmountCents, cardFeePct, cardKind)");
  });

  it("pay-invoice resolves the method before touching Stripe, and keeps the emailed card %", () => {
    expect(pay.indexOf("resolvePayChoice(")).toBeLessThan(pay.indexOf("new Stripe("));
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

describe("ACH stuck in processing: Check with Stripe", () => {
  const wh = read("supabase/functions/stripe-webhook/index.ts");
  const mi = read("supabase/functions/manage-invoice/index.ts");
  const ui = read("src/pages/admin/Invoices.tsx");

  it("maps the live intent status to the event the webhook would have received", async () => {
    const { achSyncEventType } = await import("../_shared/invoice-pay");
    expect(achSyncEventType("succeeded")).toBe("payment_intent.succeeded");
    expect(achSyncEventType("requires_payment_method")).toBe("payment_intent.payment_failed");
    expect(achSyncEventType("canceled")).toBe("payment_intent.payment_failed");
    for (const inFlight of ["processing", "requires_action", "requires_confirmation", null, undefined]) {
      expect(achSyncEventType(inFlight)).toBeNull();
    }
  });

  it("the sync path needs the service-role key and is checked before any work", () => {
    const fn = wh.slice(wh.indexOf("async function handleAchSyncRequest"));
    const auth = fn.indexOf("sameSecret(auth, `Bearer ${supabaseServiceKey}`)");
    expect(auth).toBeGreaterThan(0);
    expect(auth).toBeLessThan(fn.indexOf("req.json()"));
    // Signature path untouched for everything else.
    expect(wh).toContain('if (req.headers.get("x-oev-ach-sync") === "1")');
    expect(wh).toContain("stripe.webhooks.constructEventAsync(");
  });

  it("state comes from Stripe, must belong to the invoice, and runs through the normal handler", () => {
    const fn = wh.slice(wh.indexOf("async function handleAchSyncRequest"), wh.indexOf("serve(withBuild("));
    expect(fn).toContain("stripe.paymentIntents.retrieve(intentId)");
    expect(fn).toContain("pi.metadata?.invoice_id !== invoiceId");
    expect(fn).toContain("handleStandaloneInvoiceEvent(synthetic)");
    // Stable id: a second click is an already-processed event, not a second receipt.
    expect(fn).toContain("id: `admin_sync:${pi.id}:${pi.status}`");
    // Only processing invoices are touched.
    expect(fn).toContain('inv.payment_status !== "processing"');
    // No status written directly here.
    // Only write: linking a session-only intent (round 2); status comes from the handler.
    expect(fn.match(/\.update\(/g)?.length ?? 0).toBe(1);
  });

  it("manage-invoice forwards sync_ach to stripe-webhook with the service key, admin-gated", () => {
    const authAt = mi.indexOf("authorizeAdminOrService(");
    const syncAt = mi.indexOf('body.action === "sync_ach"');
    expect(authAt).toBeGreaterThan(0);
    expect(syncAt).toBeGreaterThan(authAt);
    expect(mi).toContain('"x-oev-ach-sync": "1"');
    expect(mi).toContain("JSON.stringify({ invoice_id: invoiceId })");
  });

  it("admin shows Check with Stripe only on processing invoices", () => {
    const block = ui.slice(ui.indexOf('{inv.payment_status === "processing" && ('));
    expect(block.slice(0, 900)).toContain("Check with Stripe");
    expect(ui).toContain('manageInvoice(supabase, { action: "sync_ach", kind: "invoice", id: inv.id })');
  });

  it("office copy for each outcome", async () => {
    const { achSyncMessage } = await import("../../../src/lib/manageInvoice");
    expect(achSyncMessage({ ok: true, state: "paid", changed: true }).title).toMatch(/now paid/);
    expect(achSyncMessage({ ok: true, state: "processing", note: "x" }).title).toBe("Still processing");
    expect(achSyncMessage({ ok: true, state: "pending", changed: true, failure_reason: "R01" })).toEqual({
      title: "ACH failed: invoice is unpaid again",
      description: "R01",
    });
    expect(achSyncMessage({ ok: false, error: "boom" }).description).toBe("boom");
  });
});

describe("receipt failure after paid is recorded, not swallowed", () => {
  const wh = read("supabase/functions/stripe-webhook/index.ts");
  const fn = wh.slice(wh.indexOf("async function sendStandaloneInvoicePaidEmails"), wh.indexOf("async function handleStandaloneInvoiceEvent"));

  it("the sender returns why it failed", () => {
    expect(fn).toContain("Promise<string | null>");
    expect(fn).toContain("return `${step} failed: ${msg}`");
    expect(fn).not.toMatch(/catch \{/);
  });

  it("the paid path stores the result and alerts the office", () => {
    expect(wh).toContain("const receiptError = await sendStandaloneInvoicePaidEmails(");
    expect(wh).toContain("receipt_error: receiptError, receipt_sent_at: null");
    expect(wh).toContain("Receipt NOT sent: ${inv.invoice_number}");
  });

  it("migration and admin badge exist", () => {
    const m = read("supabase/migrations/20261204170000_invoice_receipt_status.sql");
    expect(m).toContain("ADD COLUMN IF NOT EXISTS receipt_sent_at timestamptz");
    expect(m).toContain("ADD COLUMN IF NOT EXISTS receipt_error text");
    expect(read("src/pages/admin/Invoices.tsx")).toContain("Receipt not sent");
  });
});

describe("payments-auditor round 2 (receipt + sync edge cases)", () => {
  const wh = read("supabase/functions/stripe-webhook/index.ts");
  const sender = wh.slice(wh.indexOf("async function sendStandaloneInvoicePaidEmails"), wh.indexOf("async function handleStandaloneInvoiceEvent"));

  it("an office-email failure does not skip the customer receipt", () => {
    const officeTry = sender.indexOf("// The office copy failing must not cost the customer their receipt.");
    const officeCatch = sender.indexOf("Office 'Invoice Paid' email not sent:");
    const customer = sender.indexOf('step = "customer receipt"');
    expect(officeTry).toBeGreaterThan(0);
    expect(officeCatch).toBeGreaterThan(officeTry);
    expect(customer).toBeGreaterThan(officeCatch);
  });

  it("a close error after both sends is not reported as an unsent receipt", () => {
    expect(sender).toMatch(/try \{\s*await smtpClient\.close\(\);\s*\} catch/);
  });

  it("the paid update itself flags the receipt as pending until it goes out", () => {
    const fn = wh.slice(wh.indexOf("async function handleStandaloneInvoiceEvent"));
    const paidUpdate = fn.slice(fn.indexOf('payment_status: "paid"'), fn.indexOf('.is("paid_at", null)\n    .select("id");'));
    expect(paidUpdate).toContain("receipt_error: RECEIPT_PENDING");
    expect(fn).toContain("receipt_error: null, receipt_sent_at: new Date().toISOString()");
  });

  it("sync links a session-only intent before a failure is applied", () => {
    const fn = wh.slice(wh.indexOf("async function handleAchSyncRequest"), wh.indexOf("serve(withBuild("));
    const link = fn.indexOf(".update({ stripe_payment_intent_id: pi.id })");
    expect(link).toBeGreaterThan(fn.indexOf("pi.metadata?.invoice_id !== invoiceId"));
    expect(link).toBeLessThan(fn.indexOf("handleStandaloneInvoiceEvent(synthetic)"));
    expect(fn).toContain('.is("stripe_payment_intent_id", null)');
  });
});
