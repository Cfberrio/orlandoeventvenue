import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADMIN_CLAIM_TTL_MS,
  isManualPaymentLink,
  normalizeInvoiceNumber,
  preflight,
  REUSE_MIN_REMAINING_MS,
  sessionDecision,
  type PayInvoiceRow,
} from "../_shared/invoice-pay";

// Permanent invoice pay page: orlandoeventvenue.org/pay/INV-xxxx (ClickUp 1dfqjx6wgtn).

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const NOW = Date.parse("2026-12-03T20:00:00Z");

const row = (over: Partial<PayInvoiceRow> = {}): PayInvoiceRow => ({
  payment_status: "pending",
  paid_at: null,
  payment_url: "https://orlandoeventvenue.org/pay/INV-3F6C01",
  stripe_session_id: "cs_live_1",
  recurring_template_only: false,
  admin_action_claimed_at: null,
  ...over,
});

describe("invoice number from the URL", () => {
  it("accepts both formats, any case, URL-encoded", () => {
    expect(normalizeInvoiceNumber("INV-3F6C01")).toBe("INV-3F6C01");
    expect(normalizeInvoiceNumber(" inv-a396e7 ")).toBe("INV-A396E7");
    expect(normalizeInvoiceNumber("INV-20260225-0001")).toBe("INV-20260225-0001");
    expect(normalizeInvoiceNumber("INV%2D3F6C01")).toBe("INV-3F6C01");
  });

  it("rejects anything that is not an invoice number (no filter injection)", () => {
    for (const bad of [null, 42, "", "INV-", "3F6C01", "INV-3F6C01,id.neq.x", "INV-3F6C01%", "INV-*", "INV-3F6C01/../x", "%E0%A4%A"]) {
      expect(normalizeInvoiceNumber(bad)).toBeNull();
    }
  });
});

describe("preflight: what the page may do", () => {
  it("unknown invoice and recurring templates are not found", () => {
    expect(preflight(null, NOW)).toEqual({ kind: "stop", state: "not_found" });
    expect(preflight(row({ recurring_template_only: true }), NOW)).toEqual({ kind: "stop", state: "not_found" });
  });

  it("paid wins over everything", () => {
    expect(preflight(row({ paid_at: "2026-12-01" }), NOW)).toEqual({ kind: "stop", state: "paid" });
    expect(preflight(row({ payment_status: "paid" }), NOW)).toEqual({ kind: "stop", state: "paid" });
    expect(preflight(row({ paid_at: "2026-12-01", payment_url: "https://buy.stripe.com/x" }), NOW).kind).toBe("stop");
  });

  it("void shuts the page off, even for a hand-made payment link", () => {
    expect(preflight(row({ payment_status: "void", payment_url: null }), NOW)).toEqual({ kind: "stop", state: "void" });
    expect(preflight(row({ payment_status: "void", payment_url: "https://buy.stripe.com/x" }), NOW)).toEqual({ kind: "stop", state: "void" });
  });

  it("an expired invoice can still be paid (that is the point)", () => {
    expect(preflight(row({ payment_status: "expired" }), NOW)).toEqual({ kind: "checkout" });
  });

  it("unknown statuses fail closed", () => {
    expect(preflight(row({ payment_status: "cancelled" }), NOW)).toEqual({ kind: "stop", state: "error" });
  });

  it("waits while the office is voiding / marking paid / resending", () => {
    const fresh = new Date(NOW - 30_000).toISOString();
    const stale = new Date(NOW - ADMIN_CLAIM_TTL_MS - 1).toISOString();
    expect(preflight(row({ admin_action_claimed_at: fresh }), NOW)).toEqual({ kind: "stop", state: "busy" });
    expect(preflight(row({ admin_action_claimed_at: stale }), NOW)).toEqual({ kind: "checkout" });
  });

  it("hand-made Stripe Payment Links are followed, never duplicated", () => {
    expect(isManualPaymentLink("https://buy.stripe.com/7sY00j4qL1iW7NXemc93y00")).toBe(true);
    expect(isManualPaymentLink("https://checkout.stripe.com/c/pay/cs_live_x")).toBe(false);
    expect(isManualPaymentLink("https://buy.stripe.com.evil.com/x")).toBe(false);
    expect(preflight(row({ payment_url: "https://buy.stripe.com/abc" }), NOW)).toEqual({
      kind: "manual_link",
      url: "https://buy.stripe.com/abc",
    });
  });
});

describe("sessionDecision: reuse or replace the Checkout session", () => {
  const secs = (ms: number) => Math.floor(ms / 1000);

  it("no session → new", () => {
    expect(sessionDecision(null, NOW)).toBe("new");
  });

  it("paid in Stripe but not posted yet → processing, never a second session", () => {
    expect(sessionDecision({ status: "complete", payment_status: "paid", expires_at: null, url: null }, NOW)).toBe("processing");
    expect(sessionDecision({ status: "open", payment_status: "paid", expires_at: secs(NOW + 3600e3), url: "u" }, NOW)).toBe("processing");
  });

  it("open with time left → reuse", () => {
    expect(
      sessionDecision({ status: "open", payment_status: "unpaid", expires_at: secs(NOW + REUSE_MIN_REMAINING_MS + 60_000), url: "u" }, NOW),
    ).toBe("reuse");
  });

  it("open but about to die → close it first, then new", () => {
    expect(
      sessionDecision({ status: "open", payment_status: "unpaid", expires_at: secs(NOW + 5 * 60_000), url: "u" }, NOW),
    ).toBe("expire_then_new");
    expect(sessionDecision({ status: "open", payment_status: "unpaid", expires_at: secs(NOW + 3600e3), url: null }, NOW)).toBe(
      "expire_then_new",
    );
  });

  it("expired → new", () => {
    expect(sessionDecision({ status: "expired", payment_status: "unpaid", expires_at: secs(NOW - 1000), url: null }, NOW)).toBe("new");
  });
});

describe("pay-invoice function wiring", () => {
  const fn = read("supabase/functions/pay-invoice/index.ts");

  it("is public (customers have no login) and reads with the service role", () => {
    expect(read("supabase/config.toml")).toMatch(/\[functions\.pay-invoice\]\nverify_jwt = false/);
    expect(fn).toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
  });

  it("takes only an invoice number: never an email, amount or session from the caller", () => {
    expect(fn).toMatch(/normalizeInvoiceNumber\(\(body as \{ invoice_number\?: unknown \}\)\.invoice_number\)/);
    expect(fn).not.toMatch(/body\.(customer_email|amount|session_id|url)/);
    expect(fn).toMatch(/\.eq\("invoice_number", invoiceNumber\)/);
  });

  it("closes the old session before opening a new one", () => {
    const expireOld = fn.indexOf("sessions.expire(currentSessionId)");
    const createNew = fn.indexOf("createInvoiceCheckout(");
    expect(expireOld).toBeGreaterThan(0);
    expect(expireOld).toBeLessThan(createNew);
  });

  it("stores the new session through the locked CAS and expires it when refused", () => {
    expect(fn).toMatch(/rpc\("swap_invoice_checkout_session"/);
    expect(fn).toMatch(/p_expected_session: currentSessionId/);
    const refused = fn.indexOf("if (storeError || stored !== true)");
    expect(refused).toBeGreaterThan(0);
    expect(fn.indexOf("await expireUntracked(stripe, session.id)")).toBeGreaterThan(refused);
    expect(fn).toMatch(/attempt <= 3/);
  });

  it("charges through the shared builder (same fee and 80/20 split as create-invoice)", () => {
    expect(fn).toMatch(/from "\.\.\/_shared\/invoice-checkout\.ts"/);
    expect(read("supabase/functions/create-invoice/index.ts")).toMatch(/from "\.\.\/_shared\/invoice-checkout\.ts"/);
    const shared = read("supabase/functions/_shared/invoice-checkout.ts");
    expect(shared).toContain("Math.round(totalWithFeeCents * 0.20)");
    expect(shared).toMatch(/payment_type: "standalone_invoice"/);
    expect(shared).toMatch(/invoice_id: invoice\.id/);
  });
});

describe("create-invoice emails the permanent page, not the 24h session", () => {
  const ci = read("supabase/functions/create-invoice/index.ts");

  it("payUrl goes in the email, the stored payment_url and the response", () => {
    expect(ci).toMatch(/const payUrl = invoicePayUrl\(origin, invoice\.invoice_number\)/);
    expect(ci).toMatch(/p_url: payUrl/);
    expect(ci).toMatch(/totalWithFeeFormatted,\s+payUrl,/);
    expect(ci).toMatch(/Pay here: \$\{payUrl\}/);
    expect(ci).toMatch(/payment_url: payUrl/);
    expect(ci).not.toMatch(/session\.url/);
  });

  it("the shared builder keeps the recipient from the row", () => {
    const shared = read("supabase/functions/_shared/invoice-checkout.ts");
    expect(shared).toMatch(/const customer_email = String\(invoice\.customer_email/);
  });
});

describe("webhook + database", () => {
  it("a dead 24h session does not mark a permanent-link invoice expired", () => {
    const wh = read("supabase/functions/stripe-webhook/index.ts");
    const block = wh.slice(wh.indexOf('if (event.type === "checkout.session.expired")'));
    expect(block).toMatch(/\.not\("payment_url", "like", "%\/pay\/INV-%"\)/);
  });

  it("swap_invoice_checkout_session re-checks under a lock and is service-role only", () => {
    const mig = read("supabase/migrations/20261203210000_invoice_pay_page.sql");
    expect(mig).toMatch(/FOR UPDATE/);
    expect(mig).toMatch(/v_inv\.paid_at IS NOT NULL/);
    expect(mig).toMatch(/payment_status NOT IN \('pending', 'expired'\)/);
    expect(mig).toMatch(/recurring_template_only/);
    expect(mig).toMatch(/stripe_session_id IS DISTINCT FROM p_expected_session/);
    expect(mig).toMatch(/admin_action_claimed_at > now\(\) - interval '2 minutes'/);
    expect(mig).toMatch(/_assert_admin_or_service\(\)/);
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION public\.swap_invoice_checkout_session[^;]+FROM PUBLIC, anon, authenticated;/);
    expect(mig).toMatch(/GRANT EXECUTE ON FUNCTION public\.swap_invoice_checkout_session[^;]+TO service_role;/);
  });
});

describe("front: /pay route and page", () => {
  it("route exists and only Stripe URLs are followed", () => {
    expect(read("src/App.tsx")).toMatch(/<Route path="\/pay\/:invoiceNumber" element=\{<PayInvoice \/>\} \/>/);
    const page = read("src/pages/PayInvoice.tsx");
    expect(page).toMatch(/functions\.invoke<PayResponse>\("pay-invoice"/);
    expect(page).toContain("/^https:\\/\\/(checkout|buy)\\.stripe\\.com\\//");
  });
});

describe("payments-auditor fixes (no two payable links, Void shuts everything off)", () => {
  const ci = read("supabase/functions/create-invoice/index.ts");
  const mi = read("supabase/functions/manage-invoice/index.ts");
  const shared = read("supabase/functions/_shared/invoice-checkout.ts");
  const fn = read("supabase/functions/pay-invoice/index.ts");

  it("W1: create-invoice closes the current session before opening another", () => {
    const close = ci.indexOf("closeCheckoutSession(stripe, invoice.stripe_session_id)");
    expect(close).toBeGreaterThan(0);
    expect(close).toBeLessThan(ci.indexOf("await createInvoiceCheckout("));
    expect(ci).toMatch(/closed === "paid"[\s\S]{0,200}status: 409/);
    expect(ci).toMatch(/closed === "error"[\s\S]{0,250}status: 502/);
  });

  it("W2: create-invoice refuses an invoice that still has a hand-made Payment Link", () => {
    const refuse = ci.indexOf("isManualPaymentLink(invoice.payment_url)");
    expect(refuse).toBeGreaterThan(0);
    expect(refuse).toBeLessThan(ci.indexOf("await createInvoiceCheckout("));
  });

  it("W2: Void / Mark paid / Resend shut off a hand-made Payment Link before changing the row", () => {
    expect(mi).toMatch(/\.select\("id, stripe_session_id, payment_url"\)/);
    const closeLink = mi.indexOf("closeManualPaymentLink(");
    expect(closeLink).toBeGreaterThan(0);
    expect(closeLink).toBeLessThan(mi.indexOf('payment_status: "void"'));
    expect(closeLink).toBeLessThan(mi.indexOf('payment_status: "paid"'));
    // Resend clears the dead link so create-invoice issues the /pay link.
    expect(mi.indexOf("update({ payment_url: null })")).toBeLessThan(mi.indexOf("/functions/v1/create-invoice"));
    // Deactivating alone leaves its checkouts payable: they are expired too.
    expect(shared).toMatch(/paymentLinks\.update\(link\.id, \{ active: false \}\)/);
    expect(shared).toMatch(/sessions\.list\(\{ payment_link: link!\.id/);
    // expire open checkouts BEFORE deactivating, sweep again after
    const body = shared.slice(shared.indexOf("export async function closeManualPaymentLink"));
    const first = body.indexOf("await sweep()");
    expect(first).toBeLessThan(body.indexOf("paymentLinks.update("));
    expect(body.lastIndexOf("await sweep()")).toBeGreaterThan(body.indexOf("paymentLinks.update("));
    // only a checkout for THIS invoice counts as paid
    expect(body).toMatch(/s\.metadata\?\.invoice_id === invoiceId/);
    expect(mi).toMatch(/closed === "error_link_off"[\s\S]{0,250}update\(\{ payment_url: null \}\)/);
  });

  it("W3: /pay charges the fee % stored when the invoice was sent", () => {
    // card_fee_pct (1dfqjx6y59h) first; legacy rows: processing_fee_pct once a session was stored.
    expect(fn).toContain("storedCardFeePct(invoice!)");
    expect(fn).toMatch(/if \(inv\.card_fee_pct != null\) return Number\(inv\.card_fee_pct\)/);
    expect(fn).toMatch(/inv\.stripe_session_id \? \(inv\.processing_fee_pct \?\? null\) : null/);
    expect(shared).toMatch(/storedFeePct != null/);
  });

  it("W6: a failed re-read is an error, not 'invoice not found'", () => {
    expect(fn).toMatch(/if \(rereadError\)[\s\S]{0,120}reply\("error"/);
  });
});
