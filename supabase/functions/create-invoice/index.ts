import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14.21.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { getFrontendUrl } from "../_shared/config.ts";
import { authorizeAdminOrService, supabaseAdminAuthDeps } from "../_shared/admin-auth.ts";
import { withBuild } from "../_shared/build-info.ts";
import { normalizeInvoiceCc } from "../_shared/invoice-cc.ts";
import {
  agreedCardFeePct,
  choiceCardKind,
  defaultMethodForMode,
  effectiveMode,
  feeForCheckout,
  feeForMethod,
  isManualPaymentLink,
} from "../_shared/invoice-pay.ts";
import {
  closeCheckoutSession,
  createInvoiceCheckout,
  invoicePayUrl,
  STRIPE_MIN_CENTS,
  type InvoiceLineItem,
} from "../_shared/invoice-checkout.ts";
import {
  BRAND,
  detailTable,
  displayTitle,
  emailShell,
  escapeHtml,
  gap,
  heroModule,
  para,
  primaryButton,
  referenceModule,
  sanitizeForSmtp,
  textModule,
} from "../_shared/email-layout.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

interface CreateInvoiceRequest {
  invoice_id: string;
  /** Ignored: the recipient always comes from the invoice row (S-3). */
  customer_email?: string;
  customer_name?: string;
}

function buildInvoiceEmailHTML(
  customerName: string,
  invoiceNumber: string,
  title: string,
  description: string | null,
  lineItems: InvoiceLineItem[],
  totalAmount: string,
  paymentUrl: string,
  /** Rows rendered after the services and before "Total Due" (discount, then fee). */
  extraRows: Array<[string, string]> = [],
  /** Card or ACH (ClickUp 1dfqjx6y59h): replaces the single "Total Due" row and adds a note. */
  methodBlock?: { totalRows: Array<[string, string]>; note: string },
): string {
  const firstName = escapeHtml(customerName ? customerName.split(" ")[0] : "Customer");
  const safeTitle = escapeHtml(title);

  // Copy restored verbatim from the pre-redesign template. Only the layout
  // changed — do not reword, add or remove a visible phrase.
  const detailRows: Array<[string, string]> = [
    ["Service", "Amount"],
    ...lineItems.map(
      (item) => [escapeHtml(item.label), `$${Number(item.amount).toFixed(2)}`] as [string, string],
    ),
    ...extraRows,
    ...(methodBlock ? methodBlock.totalRows : [["Total Due", totalAmount] as [string, string]]),
  ];

  const body =
    heroModule({
      display: displayTitle("Invoice", { size: 42 }),
    }) +
    gap() +
    textModule(
      `<p style="margin:0;font-size:16px;font-family:Arial,Helvetica,sans-serif;color:${BRAND.text};">Hi <strong>${firstName}</strong>,</p>` +
      para(
        `You have a new invoice from Orlando Event Venue. Please review the details below and complete your payment at your earliest convenience.`,
      ) +
      `<p style="margin:22px 0 0;font-size:20px;font-weight:bold;font-family:Arial,Helvetica,sans-serif;color:${BRAND.ink};">${safeTitle}</p>` +
      (description ? para(escapeHtml(description)) : "") +
      `<div style="margin:16px 0 0;">${detailTable(detailRows)}</div>` +
      (methodBlock ? para(methodBlock.note) : "") +
      primaryButton("Pay Now", paymentUrl) +
      `<p style="margin:14px 0 0;font-size:11.5px;line-height:1.5;color:${BRAND.muted};text-align:center;font-family:Arial,Helvetica,sans-serif;">If the button doesn't work, copy and paste this link:<br><a href="${paymentUrl}" style="word-break:break-all;color:${BRAND.accent};text-decoration:none;">${paymentUrl}</a></p>` +
      para(
        `If you have any questions about this invoice, simply reply to this email and we'll be happy to help.`,
      ) +
      para(`<strong>Orlando Event Venue</strong>`),
    ) +
    gap() +
    referenceModule([["Reference", escapeHtml(invoiceNumber)]]);

  return emailShell({
    title: `Invoice ${invoiceNumber}`,
    preview: "You have a new invoice from Orlando Event Venue.",
    body,
  });
}

serve(withBuild(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // S-3 (ClickUp 86e40ach2): this function creates a live Stripe payment
    // link and emails it. Only the admin dashboard or another edge function
    // (process-recurring-invoices, service role) may call it.
    const auth = await authorizeAdminOrService(
      req.headers.get("Authorization"),
      supabaseServiceKey,
      supabaseAdminAuthDeps(supabase),
    );
    if (!auth.ok) {
      return new Response(
        JSON.stringify({ error: auth.error }),
        { status: auth.status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { invoice_id, customer_name: requestedName }: CreateInvoiceRequest =
      await req.json();

    if (!invoice_id) {
      return new Response(
        JSON.stringify({ error: "invoice_id is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    console.log("Processing standalone invoice:", invoice_id);

    const { data: invoice, error: invoiceError } = await supabase
      .from("invoices")
      .select("*")
      .eq("id", invoice_id)
      .single();

    if (invoiceError || !invoice) {
      console.error("Invoice not found:", invoiceError);
      return new Response(
        JSON.stringify({ error: "Invoice not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // E-8 (86e40ach2): never issue a new payment link for a paid or void
    // invoice (manage-invoice resend calls this after closing the old link).
    if (invoice.paid_at || invoice.payment_status === "paid" || invoice.payment_status === "void") {
      return new Response(
        JSON.stringify({ error: `Invoice is ${invoice.paid_at ? "paid" : invoice.payment_status}; no new link issued` }),
        { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // The recipient is the one stored on the invoice, never one supplied by
    // the caller, so a request cannot redirect a payment link elsewhere.
    const customer_email = String(invoice.customer_email ?? "").trim().toLowerCase();
    const customer_name: string | undefined = invoice.customer_name || requestedName || undefined;
    if (!customer_email || !customer_email.includes("@")) {
      return new Response(
        JSON.stringify({ error: "Invoice has no valid customer email" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const stripeSecretKey = Deno.env.get("Stripe_Secret_Key");
    if (!stripeSecretKey) {
      throw new Error("Stripe secret key not configured");
    }

    const stripe = new Stripe(stripeSecretKey, { apiVersion: "2023-10-16" });

    const origin = getFrontendUrl();
    // The customer gets the permanent page, not the session URL: a Checkout
    // session dies after 24h, the /pay page opens a fresh one on every visit.
    const payUrl = invoicePayUrl(origin, invoice.invoice_number);

    // Same guard the shared builder applies; answered here as a 400 so a bad
    // row (SQL fix, future screen) is visible to the caller, not just logs.
    const invoiceAmountCentsCheck = Math.round(Number(invoice.amount) * 100);
    if (invoiceAmountCentsCheck < STRIPE_MIN_CENTS) {
      console.error(`Invoice ${invoice.id} amount below Stripe minimum: ${invoiceAmountCentsCheck}c`);
      return new Response(
        JSON.stringify({ error: "Invoice total must be at least $0.50 to be charged" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // A hand-made Stripe Payment Link must be shut off before this invoice gets
    // another link; manage-invoice Resend does that and clears payment_url.
    if (isManualPaymentLink(invoice.payment_url)) {
      return new Response(
        JSON.stringify({ error: "This invoice still has a Stripe Payment Link. Use Resend in OEV Admin, which shuts that link off first." }),
        { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Close the session the invoice is on before opening another (a retried
    // recurring send, a second click): two open sessions = two payable links.
    if (invoice.stripe_session_id) {
      const closed = await closeCheckoutSession(stripe, invoice.stripe_session_id);
      if (closed === "paid") {
        return new Response(
          JSON.stringify({ error: "Stripe shows this invoice's current link as paid; no new link issued." }),
          { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (closed === "error") {
        return new Response(
          JSON.stringify({ error: "Could not close the invoice's current Stripe link; nothing was sent. Try again." }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // card (default), ach, or choice. A choice invoice is sent with a card
    // session stored; the /pay page swaps it if the payer picks ACH.
    // Card only until INVOICE_ACH_ENABLED=true (see effectiveMode).
    const mode = effectiveMode(invoice.payment_method_mode, Deno.env.get("INVOICE_ACH_ENABLED") === "true");
    const method = defaultMethodForMode(mode);
    // Lease with an agreed card fee: that % on credit, nothing on debit.
    const agreedPct = agreedCardFeePct(invoice.agreed_card_fee_pct);
    const { session, cardFeePct, FEE_PCT, FEE_LABEL, feeCents, totalWithFeeCents, invoiceAmountCents } =
      await createInvoiceCheckout(stripe, supabase, { ...invoice, customer_name }, origin, agreedPct ?? undefined, method, choiceCardKind(method, agreedPct));

    // Discount context for the email (the charge itself is built in the shared module).
    const discountAmount = Number(invoice.discount_amount ?? 0);
    const hasDiscount = discountAmount > 0;
    const invoiceSubtotal = Number(invoice.subtotal ?? invoice.amount);
    const discountLabel =
      invoice.discount_type === "percent" && invoice.discount_value != null
        ? `Discount (${Number(invoice.discount_value)}%)`
        : "Discount";
    const rawLineItems: InvoiceLineItem[] | null = invoice.line_items;

    // E-8 (Codex review): store the session only if the invoice is still
    // unpaid, not void, on the session we started from, and (recurring child)
    // its parent is still active. Otherwise close the new session and send
    // nothing: an untracked live link could be paid after a void.
    const { data: persisted, error: persistError } = await supabase.rpc("persist_invoice_session", {
      p_invoice_id: invoice.id,
      p_expected_session: invoice.stripe_session_id ?? null,
      p_session_id: session.id,
      p_url: payUrl,
      p_fee_pct: FEE_PCT,
      p_fee: feeCents / 100,
      p_total: totalWithFeeCents / 100,
      // The card % this email states; pay-invoice charges card at this rate later.
      p_card_fee_pct: cardFeePct,
    });
    if (persistError || persisted !== true) {
      console.error("[create-invoice] session not stored; expiring it", persistError ?? "state changed");
      try {
        await stripe.checkout.sessions.expire(session.id);
      } catch (expireErr) {
        console.error(`[create-invoice] CRITICAL: could not expire untracked session ${session.id}`, expireErr);
      }
      return new Response(
        JSON.stringify({
          error: persistError
            ? "Could not save the payment link; nothing was sent. Try again."
            : "The invoice changed (paid, voided, or a newer link exists); nothing was sent.",
        }),
        { status: persistError ? 500 : 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const gmailUser = Deno.env.get("GMAIL_USER");
    const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");
    // M-31 (86e40ach2): callers (the recurring run) need to know the email
    // actually went out; a payment_url alone is not delivery.
    let emailSent = false;

    if (gmailUser && gmailPassword) {
      try {
        const client = new SMTPClient({
          connection: {
            hostname: "smtp.gmail.com",
            port: 465,
            tls: true,
            auth: { username: gmailUser, password: gmailPassword },
          },
        });

        const totalWithFeeFormatted = `$${(totalWithFeeCents / 100).toFixed(2)}`;

        // The email keeps the itemized breakdown that Stripe cannot show when a
        // discount collapses the checkout into a single line. Services are listed
        // at their pre-discount amounts (summing to the subtotal), then the
        // discount and the fee, so the rows add up to Total Due.
        const emailLineItems: InvoiceLineItem[] =
          rawLineItems && Array.isArray(rawLineItems) && rawLineItems.length > 0
            ? rawLineItems
            : [{ label: invoice.title, amount: invoiceSubtotal }];

        const extraRows: Array<[string, string]> = [];
        if (hasDiscount) {
          extraRows.push([escapeHtml(discountLabel), `−$${discountAmount.toFixed(2)}`]);
        }
        const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
        let methodBlock: { totalRows: Array<[string, string]>; note: string } | undefined;
        let subjectTotal = totalWithFeeFormatted;
        if (agreedPct != null && mode !== "ach") {
          // Credit, debit and (choice) bank transfer each have their own total.
          const credit = feeForCheckout("card", invoiceAmountCents, cardFeePct, "credit");
          const debitTotal = money(invoiceAmountCents);
          const creditTotal = money(invoiceAmountCents + credit.feeCents);
          const ach = mode === "choice" ? feeForMethod("us_bank_account", invoiceAmountCents, cardFeePct) : null;
          const achTotal = ach ? money(invoiceAmountCents + ach.feeCents) : null;
          methodBlock = {
            totalRows: [
              ["Total by debit card (no fee)", debitTotal],
              ...(ach && achTotal ? [[`Total by bank transfer (ACH), incl. ${ach.label}`, achTotal] as [string, string]] : []),
              [`Total by credit card, incl. ${credit.label}`, creditTotal],
            ],
            note: ach
              ? "You can pay by debit card, bank transfer (ACH) or credit card; you'll choose on the payment page. Bank transfers usually take about 4 business days to clear."
              : "You can pay by debit card or credit card; you'll choose on the payment page.",
          };
          subjectTotal = [`${debitTotal} (debit)`, ...(achTotal ? [`${achTotal} (ACH)`] : []), `${creditTotal} (credit)`]
            .join(", ").replace(/, ([^,]*)$/, " or $1");
        } else if (mode === "choice") {
          // Both options, each with its own fee, so the payer sees the real
          // price of each before picking on the /pay page.
          const card = feeForMethod("card", invoiceAmountCents, cardFeePct);
          const ach = feeForMethod("us_bank_account", invoiceAmountCents, cardFeePct);
          const achTotal = money(invoiceAmountCents + ach.feeCents);
          const cardTotal = money(invoiceAmountCents + card.feeCents);
          methodBlock = {
            totalRows: [
              [`Total by bank transfer (ACH), incl. ${ach.label}`, achTotal],
              [`Total by card, incl. ${card.label}`, cardTotal],
            ],
            note: "You can pay by bank transfer (ACH) or by card; you'll choose on the payment page. Bank transfers usually take about 4 business days to clear.",
          };
          subjectTotal = `${achTotal} (ACH) or ${cardTotal} (card)`;
        } else {
          extraRows.push([FEE_LABEL, money(feeCents)]);
          if (mode === "ach") {
            methodBlock = {
              totalRows: [["Total Due", totalWithFeeFormatted]],
              note: "This invoice is paid by bank transfer (ACH) from a US bank account. Bank transfers usually take about 4 business days to clear.",
            };
          }
        }

        const emailHTML = sanitizeForSmtp(buildInvoiceEmailHTML(
          customer_name || invoice.customer_name || "Customer",
          invoice.invoice_number,
          invoice.title,
          invoice.description,
          emailLineItems,
          totalWithFeeFormatted,
          payUrl,
          extraRows,
          methodBlock,
        ));

        // Leases page: other people at the tenant copied on the same email
        // (stored on the invoice row, like the main recipient).
        const ccEmails = normalizeInvoiceCc(invoice.cc_emails, customer_email);

        await client.send({
          from: `"Orlando Event Venue" <${gmailUser}>`,
          to: customer_email,
          ...(ccEmails.length > 0 ? { cc: ccEmails } : {}),
          subject: `Invoice ${invoice.invoice_number}: ${subjectTotal} | Orlando Event Venue`,
          content: `You have a new invoice of ${subjectTotal} from Orlando Event Venue. Pay here: ${payUrl}`,
          html: emailHTML,
        });

        await client.close();
        emailSent = true;
        console.log("Invoice email sent to:", customer_email, ccEmails.length ? `cc ${ccEmails.length}` : "");
        const { error: sentError } = await supabase
          .from("invoices")
          .update({ email_sent_at: new Date().toISOString() })
          .eq("id", invoice.id);
        if (sentError) console.error("Could not record email_sent_at:", sentError);
      } catch (emailError) {
        console.error("Error sending invoice email:", emailError);
      }
    } else {
      console.warn("Gmail credentials not configured, skipping invoice email");
    }

    return new Response(
      JSON.stringify({
        success: true,
        payment_url: payUrl,
        session_id: session.id,
        email_sent: emailSent,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: unknown) {
    console.error("Error in create-invoice:", error);
    const errorMessage = error instanceof Error ? error.message : "Internal server error";
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}));
