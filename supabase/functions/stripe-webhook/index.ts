import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14.21.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { getFrontendUrl } from "../_shared/config.ts";
import { splitLabel, type DepositSplitInput } from "../_shared/deposit-split.ts";
import {
  ADDON_PAYMENT_LABEL,
  addonFee,
  addonReceiptLines,
  addonReceiptRows,
  addonReceiptSubject,
  feeLabel,
  type AddonReceiptLine,
} from "../_shared/addon-receipt.ts";
import {
  BRAND,
  detailTable,
  displayTitle,
  emailShell,
  escapeHtml,
  gap,
  heroModule,
  para,
  sanitizeForSmtp,
  textModule,
} from "../_shared/email-layout.ts";
import { sendPurchase } from "../_shared/meta-capi.ts";
import { logBookingEvent, sendBillingAlert } from "../_shared/billing-server.ts";

import { withBuild } from "../_shared/build-info.ts";
import { eventTypeLabel } from "../_shared/event-types.ts";
import {
  ACH_FEE_PCT,
  achFeeLabel,
  achSyncEventType,
  invoiceWebhookAction,
  parsePayMethod,
  cardKindMismatch,
  sessionPayMethod,
  type InvoiceWebhookAction,
  type PayMethod,
} from "../_shared/invoice-pay.ts";
const stripe = new Stripe(Deno.env.get("Stripe_Secret_Key") || "", {
  apiVersion: "2023-10-16",
});

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
// An unfinished stripe_event_log claim older than this is treated as abandoned.
const STALE_CLAIM_MS = 5 * 60 * 1000;

/** Orlando calendar date of an instant (M-11: revenue was dated by the UTC
 * day of the worker clock; a delayed webhook landed on the retry day). */
function orlandoDate(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(at);
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function deriveProcessingFee(amountPaid: number, baseAmount: unknown): { fee: number; pct: number | null } {
  const base = Number(baseAmount ?? 0);
  const fee = roundMoney(Math.max(0, amountPaid - base));
  const pct = base > 0 ? roundMoney((fee / base) * 100) : null;
  return { fee, pct };
}

/**
 * Helper to sync booking to GHL contact/opportunity.
 */
async function syncToGHL(bookingId: string): Promise<void> {
  const ghlWebhookUrl = Deno.env.get("GHL_BOOKING_WEBHOOK_URL");
  if (!ghlWebhookUrl) {
    console.log("GHL_BOOKING_WEBHOOK_URL not configured, skipping contact sync");
    return;
  }

  try {
    const response = await fetch(`${supabaseUrl}/functions/v1/sync-to-ghl`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${Deno.env.get("SUPABASE_ANON_KEY")}`,
      },
      body: JSON.stringify({ booking_id: bookingId }),
    });

    if (!response.ok) {
      console.error("Failed to sync booking to GHL contact:", bookingId, response.status);
    } else {
      console.log("Successfully synced booking to GHL contact:", bookingId);
    }
  } catch {
    console.error("Error syncing booking to GHL contact:", bookingId);
  }
}

/**
 * Helper to sync booking to GHL Calendar.
 */
async function syncToGHLCalendar(bookingId: string): Promise<void> {
  try {
    const response = await fetch(`${supabaseUrl}/functions/v1/sync-ghl-calendar`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
      },
      body: JSON.stringify({ booking_id: bookingId, skip_if_unchanged: false }),
    });

    if (!response.ok) {
      console.error("Failed to sync booking to GHL calendar:", bookingId, response.status);
    } else {
      console.log("Successfully synced booking to GHL calendar:", bookingId);
    }
  } catch {
    console.error("Error syncing booking to GHL calendar:", bookingId);
  }
}

/**
 * Send internal payment notification email to admin
 */
async function sendInternalPaymentEmail(
  booking: Record<string, unknown>,
  paymentType: "deposit" | "balance" | "addon",
  amountPaid: number,
  currency: string,
  sessionId: string,
  paymentIntentId: string | null,
  addon?: { rows: Array<[string, string]> }
): Promise<void> {
  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");

  if (!gmailUser || !gmailPassword) {
    console.error("Gmail credentials not configured, skipping internal email");
    return;
  }

  const reservationNumber = booking.reservation_number || booking.id;
  const split = booking as DepositSplitInput;
  // Add-on invoices are paid in full on top of the booking: never label them
  // as a deposit (they used to read "Payment Received (Deposit (50%))").
  const paymentLabel = paymentType === "addon"
    ? ADDON_PAYMENT_LABEL
    : paymentType === "deposit"
    ? `Deposit (${splitLabel("deposit", split).replace("First ", "")})`
    : `Balance (Remaining ${splitLabel("balance", split).replace("Final ", "")})`;
  const subjectPrefix = paymentType === "addon" ? "Add-on Invoice" : paymentType === "deposit" ? "Deposit" : "Balance";
  const paymentTypeText = paymentType === "addon" ? "add-on invoice" : paymentType;
  const bookingFeeLabel = feeLabel((booking as { processing_fee_pct?: number | string | null }).processing_fee_pct);
  
  const adminUrl = `${getFrontendUrl()}/admin/bookings/${booking.id}`;

  const formatDate = (dateString: string | null) => {
    if (!dateString) return "N/A";
    const date = new Date(dateString);
    return date.toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  };

  const formatTime = (timeString: string | null) => {
    if (!timeString) return "N/A";
    const [hours, minutes] = timeString.split(":");
    const hour = parseInt(hours, 10);
    const ampm = hour >= 12 ? "PM" : "AM";
    const hour12 = hour % 12 || 12;
    return `${hour12}:${minutes} ${ampm}`;
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
    }).format(amount);
  };

  const emailHTML = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
</head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:Arial,sans-serif;">
<div style="max-width:600px;margin:20px auto;background:white;padding:0;">

<div style="background:#059669;padding:30px;color:white;">
<h1 style="margin:0;font-size:24px;">Payment Received (${paymentLabel})</h1>
<p style="margin:10px 0 0;">A ${paymentTypeText} payment has been processed.</p>
<p style="margin:10px 0 0;font-size:12px;">Reservation ${reservationNumber}</p>
</div>

<div style="padding:30px;">

<div style="background:#ecfdf5;border:2px solid #10b981;padding:20px;text-align:center;margin:0 0 20px;">
<p style="margin:0;font-size:12px;color:#065f46;">AMOUNT PAID</p>
<p style="margin:5px 0;font-size:32px;font-weight:bold;color:#059669;">
${formatCurrency(amountPaid)} ${currency.toUpperCase()}
</p>
</div>

<p style="margin:0 0 10px;font-weight:bold;">Booking Details:</p>
<table width="100%" style="margin:0 0 20px;">
<tr>
<td style="padding:5px 0;color:#666;">Reservation:</td>
<td style="padding:5px 0;"><strong>${reservationNumber}</strong></td>
</tr>
<tr>
<td style="padding:5px 0;color:#666;">Client Name:</td>
<td style="padding:5px 0;"><strong>${booking.full_name || "N/A"}</strong></td>
</tr>
<tr>
<td style="padding:5px 0;color:#666;">Client Email:</td>
<td style="padding:5px 0;"><strong>${booking.email || "N/A"}</strong></td>
</tr>
<tr>
<td style="padding:5px 0;color:#666;">Client Phone:</td>
<td style="padding:5px 0;"><strong>${booking.phone || "N/A"}</strong></td>
</tr>
<tr>
<td style="padding:5px 0;color:#666;">Event Type:</td>
<td style="padding:5px 0;"><strong>${booking.event_type ? eventTypeLabel(booking.event_type as string, booking.event_type_other as string | null | undefined) : "N/A"}</strong></td>
</tr>
<tr>
<td style="padding:5px 0;color:#666;">Event Date:</td>
<td style="padding:5px 0;"><strong>${formatDate(booking.event_date as string)}</strong></td>
</tr>
<tr>
<td style="padding:5px 0;color:#666;">Event Time:</td>
<td style="padding:5px 0;"><strong>${formatTime(booking.start_time as string)} - ${formatTime(booking.end_time as string)}</strong></td>
</tr>
<tr>
<td style="padding:5px 0;color:#666;">Booking Type:</td>
<td style="padding:5px 0;"><strong>${booking.booking_type === "daily" ? "Full Day" : "Hourly"}</strong></td>
</tr>
<tr>
<td style="padding:5px 0;color:#666;">Guests:</td>
<td style="padding:5px 0;"><strong>${booking.number_of_guests || "N/A"}</strong></td>
</tr>
</table>

${addon ? `<p style="margin:0 0 10px;font-weight:bold;">Add-on Invoice (separate from the booking total):</p>
<table width="100%" style="margin:0 0 20px;">
${addon.rows.map(([k, v]) => `<tr>
<td style="padding:5px 0;color:#666;">${escapeHtml(k)}</td>
<td style="padding:5px 0;"><strong>${escapeHtml(v)}</strong></td>
</tr>`).join("\n")}
</table>
<p style="margin:0 0 20px;font-size:12px;color:#666;">The booking's deposit, balance and status below did not change with this payment.</p>
` : ""}<p style="margin:0 0 10px;font-weight:bold;">${addon ? "Booking (unchanged):" : "Payment Summary:"}</p>
<table width="100%" style="margin:0 0 20px;">
<tr>
<td style="padding:5px 0;color:#666;">Payment Type:</td>
<td style="padding:5px 0;"><strong>${paymentTypeText}</strong></td>
</tr>
<tr>
<td style="padding:5px 0;color:#666;">Current Status:</td>
<td style="padding:5px 0;"><strong>${booking.payment_status || "N/A"}</strong></td>
</tr>
<tr>
<td style="padding:5px 0;color:#666;">Total Amount:</td>
<td style="padding:5px 0;"><strong>${formatCurrency(Number(booking.total_amount) || 0)}</strong></td>
</tr>
<tr>
<td style="padding:5px 0;color:#666;">Deposit Amount:</td>
<td style="padding:5px 0;"><strong>${formatCurrency(Number(booking.deposit_amount) || 0)}</strong></td>
</tr>
<tr>
<td style="padding:5px 0;color:#666;">Balance Amount:</td>
<td style="padding:5px 0;"><strong>${formatCurrency(Number(booking.balance_amount) || 0)}</strong></td>
</tr>
<tr>
<td style="padding:5px 0;color:#666;">${bookingFeeLabel}:</td>
<td style="padding:5px 0;"><strong>Applied per transaction</strong></td>
</tr>
</table>

<div style="text-align:center;margin:20px 0;">
<a href="${adminUrl}" style="display:inline-block;background:#059669;color:white;padding:12px 24px;text-decoration:none;font-weight:bold;border-radius:8px;">
View Booking in Admin
</a>
</div>

<div style="background:#f9fafb;padding:15px;margin:20px 0;font-size:11px;color:#666;">
<p style="margin:0;"><strong>Technical IDs:</strong></p>
<p style="margin:5px 0 0;">Booking ID: ${booking.id}</p>
<p style="margin:5px 0 0;">Stripe Session ID: ${sessionId}</p>
<p style="margin:5px 0 0;">Payment Intent ID: ${paymentIntentId || "N/A"}</p>
</div>

</div>

<div style="padding:20px 30px;background:#f9fafb;font-size:11px;color:#999;border-top:1px solid #ddd;">
<p style="margin:0;font-weight:bold;color:#666;">Orlando Event Venue Team</p>
<p style="margin:5px 0 0;">3847 E Colonial Dr, Orlando, FL 32803</p>
<p style="margin:5px 0 0;">Orlandoeventvenue@gmail.com | (407) 974-5979</p>
<p style="margin:8px 0 0;">This is an internal notification. Do not forward to customers.</p>
</div>

</div>
</body>
</html>`;

  try {
    const client = new SMTPClient({
      connection: {
        hostname: "smtp.gmail.com",
        port: 465,
        tls: true,
        auth: {
          username: gmailUser,
          password: gmailPassword,
        },
      },
    });

    await client.send({
      from: gmailUser,
      to: "orlandoglobalministries@gmail.com",
      subject: `OEV Payment Received (${subjectPrefix}): ${reservationNumber}`,
      content: `Payment received: ${paymentTypeText} - ${formatCurrency(amountPaid)} for booking ${reservationNumber}`,
      html: emailHTML,
    });

    await client.close();
    console.log(`Internal ${paymentTypeText} payment email sent successfully`);
  } catch {
    console.error("Error sending internal payment email for booking:", booking.id);
  }
}

/**
 * Customer receipt for a paid add-on invoice. Returns null when sent, or why
 * it was not (the caller records it for the office; the payment stands).
 */
async function sendAddonReceiptEmail(
  booking: Record<string, unknown>,
  rows: Array<[string, string]>,
  amountPaid: number,
): Promise<string | null> {
  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!gmailUser || !gmailPassword) return "Email is not configured (GMAIL_USER / GMAIL_APP_PASSWORD missing)";
  const to = String(booking.email ?? "").trim();
  if (!to || !to.includes("@")) return "Booking has no customer email";

  const reservationNumber = String(booking.reservation_number || booking.id);
  const firstName = String(booking.full_name ?? "").trim().split(" ")[0] || "there";
  const amt = `$${amountPaid.toFixed(2)}`;
  let eventDateText = "";
  if (booking.event_date) {
    const d = new Date(`${booking.event_date}T00:00:00`);
    if (!Number.isNaN(d.getTime())) {
      eventDateText = d.toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    }
  }

  const body =
    heroModule({ display: displayTitle("Payment Confirmation", { size: 36 }) }) +
    gap() +
    textModule(
      `<p style="margin:0;font-size:16px;font-family:Arial,Helvetica,sans-serif;color:${BRAND.text};">Hi <strong>${escapeHtml(firstName)}</strong>,</p>` +
      para(`Thank you! We received your payment for the additional services on reservation <strong>${escapeHtml(reservationNumber)}</strong>${eventDateText ? ` for your event on ${escapeHtml(eventDateText)}` : ""}. These services are paid in full.`) +
      `<div style="background:${BRAND.softBlue};border-radius:14px;padding:22px;text-align:center;margin:22px 0 0;">` +
      `<p style="margin:0 0 6px;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:${BRAND.accentDeep};text-transform:uppercase;letter-spacing:1.5px;">Payment Complete</p>` +
      `<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:32px;font-weight:bold;color:${BRAND.success};">${amt}</p>` +
      `</div>` +
      `<p style="margin:20px 0 4px;font-size:20px;font-weight:bold;font-family:Arial,Helvetica,sans-serif;color:${BRAND.ink};">Additional Services</p>` +
      detailTable(rows.map(([k, v]) => [escapeHtml(k), escapeHtml(v)] as [string, string])) +
      para(`Please keep this email as your receipt. If you have any questions, simply reply to this email and we'll be happy to help.`) +
      para(`<strong>Orlando Event Venue</strong>`),
    );
  const html = sanitizeForSmtp(emailShell({
    title: "Payment Confirmation",
    preview: `Thank you for your payment of ${amt} for additional services on ${reservationNumber}.`,
    body,
  }));

  try {
    const client = new SMTPClient({
      connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: gmailUser, password: gmailPassword } },
    });
    await client.send({
      from: `"Orlando Event Venue" <${gmailUser}>`,
      to,
      subject: addonReceiptSubject(reservationNumber),
      content: `Thank you for your payment of ${amt} for additional services on reservation ${reservationNumber}. These services are paid in full.`,
      html,
    });
    try {
      await client.close();
    } catch (e) {
      console.warn("SMTP close failed after add-on receipt:", reservationNumber, e instanceof Error ? e.message : e);
    }
    return null;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("Add-on receipt not sent:", reservationNumber, msg);
    return `customer receipt failed: ${msg}`.slice(0, 500);
  }
}

// ---------------------------------------------------------------------------
// Standalone invoices (no booking): card and ACH (ClickUp 1dfqjx6y59h).
//
//   checkout.session.completed, payment_status "paid"    → paid + receipts (card)
//   checkout.session.completed, payment_status "unpaid"  → processing (ACH debit
//                                                          started; office told)
//   checkout.session.async_payment_succeeded             → paid + receipts (ACH)
//   checkout.session.async_payment_failed                → back to pending, the
//                                                          /pay link works again,
//                                                          office alerted
//   payment_intent.payment_failed / .canceled            → same as failed, only
//                                                          for an invoice that is
//                                                          processing on THAT intent
//   payment_intent.succeeded                             → paid (fallback if an
//                                                          async event is missed)
// Paid means Stripe confirmed the money: an ACH invoice never shows paid while
// the debit is in flight. Every transition is conditional on the current
// state, and each event is claimed once in stripe_event_log.
const STANDALONE_INVOICE_EVENTS = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "payment_intent.payment_failed",
  "payment_intent.canceled",
  "payment_intent.succeeded",
]);

const RECEIPT_PENDING = "Paid, but sending the receipt did not finish";

const INVOICE_READ_COLUMNS =
  "paid_at, payment_status, customer_email, customer_name, title, description, amount, subtotal, discount_type, discount_value, discount_amount, invoice_number, line_items, processing_fee, processing_fee_pct, card_fee_pct, total_charged, paid_via, stripe_payment_intent_id, ach_failed_at, paid_offline_method";

// deno-lint-ignore no-explicit-any
type InvoiceRow = Record<string, any>;

// The ACH % the session itself charged (metadata.fee_pct). Sessions opened
// before that key existed came from the old rate (0.8%): use the % stored on
// the row when the session was swapped in, if it is an ACH-sized one.
function sessionAchFeePct(raw: unknown, storedPct: unknown): number {
  const pct = (v: unknown) => {
    const n = Number(v);
    return v != null && v !== "" && Number.isFinite(n) && n >= 0 ? n : null;
  };
  const fromSession = pct(raw);
  if (fromSession != null) return fromSession;
  const stored = pct(storedPct);
  return stored != null && stored <= ACH_FEE_PCT ? stored : ACH_FEE_PCT;
}

function isStandaloneInvoiceEvent(event: Stripe.Event): boolean {
  if (!STANDALONE_INVOICE_EVENTS.has(event.type)) return false;
  // deno-lint-ignore no-explicit-any
  const obj = event.data.object as any;
  return (obj?.metadata?.payment_type || obj?.metadata?.paymentType) === "standalone_invoice";
}

async function sendOfficeInvoiceNotice(subject: string, lines: string[]): Promise<void> {
  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!gmailUser || !gmailPassword) return;
  try {
    const client = new SMTPClient({
      connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: gmailUser, password: gmailPassword } },
    });
    await client.send({
      from: gmailUser,
      to: gmailUser,
      subject,
      content: lines.join("\n"),
      html: sanitizeForSmtp(
        `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body style="font-family:Arial,sans-serif;font-size:14px;color:#111827;">` +
        lines.map((l) => `<p style="margin:0 0 10px;">${escapeHtml(l)}</p>`).join("") +
        `<p style="margin:16px 0 0;font-size:11px;color:#999;">Internal notification. Do not forward to customers.</p></body></html>`,
      ),
    });
    await client.close();
  } catch (e) {
    console.error("[standalone-invoice] office notice not sent:", subject, e);
  }
}

/**
 * Receipt to the customer + "Invoice Paid" to the office. Same emails as before
 * ACH existed. Returns null when both went out, otherwise why not, so the
 * caller can put it on the invoice (it used to be swallowed: paid, no receipt,
 * nobody knew).
 */
async function sendStandaloneInvoicePaidEmails(inv0: InvoiceRow, invoiceId: string, amountPaid: number, paidVia: PayMethod): Promise<string | null> {
  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!gmailUser || !gmailPassword) return "Email is not configured (GMAIL_USER / GMAIL_APP_PASSWORD missing)";
  let step = "connect";

  {
    try {
      const smtpClient = new SMTPClient({
        connection: {
          hostname: "smtp.gmail.com",
          port: 465,
          tls: true,
          auth: { username: gmailUser, password: gmailPassword },
        },
      });

      const inv = inv0;
      // What the customer actually paid = subtotal + processing fee.
      // Prefer the persisted total_charged; fall back to Stripe's amount_total (source of truth).
      const subtotalAmt = Number(inv.amount);
      const totalPaidAmt = inv.total_charged != null ? Number(inv.total_charged) : amountPaid;
      const feeAmt = inv.processing_fee != null
        ? Number(inv.processing_fee)
        : Math.max(0, Math.round((totalPaidAmt - subtotalAmt) * 100) / 100);
      const feePct = inv.processing_fee_pct != null ? Number(inv.processing_fee_pct) : 3.5;
      const amtFormatted = `$${totalPaidAmt.toFixed(2)}`;

      // The office copy failing must not cost the customer their receipt.
      try {
      await smtpClient.send({
        from: gmailUser,
        to: gmailUser,
        subject: `Invoice Paid: ${inv.invoice_number}, ${amtFormatted}`,
        content: `Invoice ${inv.invoice_number} (${inv.title}) has been paid by ${inv.customer_email}${paidVia === "us_bank_account" ? " by bank transfer (ACH, cleared)" : ""}. Amount: ${amtFormatted}.`,
        html: `<!DOCTYPE html><html><head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:Arial,sans-serif;">
<div style="max-width:600px;margin:20px auto;background:white;padding:0;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
<div style="background:#059669;padding:40px 30px;text-align:center;color:white;">
<h1 style="margin:0;font-size:28px;letter-spacing:1px;">INVOICE PAID</h1>
<p style="margin:12px 0 0;font-size:16px;color:#d1fae5;">A standalone invoice payment has been received.</p>
</div>
<div style="padding:30px;">
<div style="background:#ecfdf5;border:2px solid #10b981;padding:20px;text-align:center;margin:0 0 25px;border-radius:8px;">
<p style="margin:0;font-size:12px;color:#065f46;text-transform:uppercase;letter-spacing:1px;">Amount Received</p>
<p style="margin:5px 0;font-size:32px;font-weight:bold;color:#059669;">${amtFormatted}</p>
</div>
<p style="margin:0 0 15px;font-weight:bold;font-size:15px;color:#111827;">Invoice Details:</p>
<table width="100%" style="border-collapse:collapse;font-size:14px;">
<tr style="border-bottom:1px solid #f3f4f6;"><td style="padding:10px 0;color:#666;width:40%;">Invoice</td><td style="padding:10px 0;font-weight:bold;color:#111827;">${inv.invoice_number}</td></tr>
<tr style="border-bottom:1px solid #f3f4f6;"><td style="padding:10px 0;color:#666;">Title</td><td style="padding:10px 0;color:#111827;">${inv.title}</td></tr>
<tr style="border-bottom:1px solid #f3f4f6;"><td style="padding:10px 0;color:#666;">Customer Email</td><td style="padding:10px 0;color:#111827;">${inv.customer_email}</td></tr>
<tr style="border-bottom:1px solid #f3f4f6;"><td style="padding:10px 0;color:#666;">Method</td><td style="padding:10px 0;color:#111827;">${paidVia === "us_bank_account" ? "Bank transfer (ACH)" : "Card"}</td></tr>
<tr><td style="padding:10px 0;color:#666;">Amount</td><td style="padding:10px 0;font-weight:bold;color:#059669;">${amtFormatted}</td></tr>
</table>
</div>
<div style="padding:20px 30px;background:#f9fafb;font-size:11px;color:#999;border-top:1px solid #ddd;">
<p style="margin:0;font-weight:bold;color:#666;">Orlando Event Venue Team</p>
<p style="margin:5px 0 0;">3847 E Colonial Dr, Orlando, FL 32803</p>
<p style="margin:5px 0 0;">Orlandoeventvenue@gmail.com | (407) 974-5979</p>
<p style="margin:8px 0 0;">This is an internal notification. Do not forward to customers.</p>
</div>
</div></body></html>`,
      });
      } catch (e) {
        console.error("Office 'Invoice Paid' email not sent:", invoiceId, e instanceof Error ? e.message : e);
      }

      const custName = inv.customer_name ? inv.customer_name.split(" ")[0] : "Customer";
      // With a discount the line items sum to the pre-discount subtotal, not
      // to what was paid, so the discount needs its own row or the receipt
      // rows will not add up to Total Paid.
      const discountAmt = Number(inv.discount_amount ?? 0);
      const preDiscountAmt = inv.subtotal != null ? Number(inv.subtotal) : subtotalAmt;
      const baseLineItems = inv.line_items && Array.isArray(inv.line_items) && inv.line_items.length > 0
        ? inv.line_items
        : [{ label: inv.title, amount: preDiscountAmt }];
      const receiptRows: Array<[string, string]> = baseLineItems.map(
        (item: { label: string; amount: number }) =>
          [escapeHtml(item.label), `$${Number(item.amount).toFixed(2)}`] as [string, string],
      );
      if (discountAmt > 0) {
        const discountLabel =
          inv.discount_type === "percent" && inv.discount_value != null
            ? `Discount (${Number(inv.discount_value)}%)`
            : "Discount";
        receiptRows.push([escapeHtml(discountLabel), `−$${discountAmt.toFixed(2)}`]);
      }
      // Append the processing fee so the receipt line items sum to the Total Paid.
      if (feeAmt > 0) {
        receiptRows.push([
                paidVia === "us_bank_account"
                  ? achFeeLabel(feePct)
                  : `Processing Fee (${feePct}%)`,
                `$${feeAmt.toFixed(2)}`,
              ]);
      }
      receiptRows.push(["Total Paid", amtFormatted]);
      const descBlock = inv.description
        ? `<p style="margin:0 0 12px;font-size:14px;color:${BRAND.muted};line-height:1.6;">${escapeHtml(inv.description)}</p>`
        : "";

      const customerBody =
        heroModule({
          display: displayTitle("Payment Confirmation", { size: 36 }),
        }) +
        gap() +
        textModule(
          `<p style="margin:0;font-size:16px;font-family:Arial,Helvetica,sans-serif;color:${BRAND.text};">Hi <strong>${escapeHtml(custName)}</strong>,</p>` +
          para(`Thank you for your payment! Your invoice has been successfully processed. Here's a summary of your transaction:`) +
          `<div style="background:${BRAND.softBlue};border-radius:14px;padding:22px;text-align:center;margin:22px 0 0;">` +
          `<p style="margin:0 0 6px;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:${BRAND.accentDeep};text-transform:uppercase;letter-spacing:1.5px;">Payment Complete</p>` +
          `<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:32px;font-weight:bold;color:${BRAND.success};">${amtFormatted}</p>` +
          `</div>` +
          `<p style="margin:20px 0 4px;font-size:20px;font-weight:bold;font-family:Arial,Helvetica,sans-serif;color:${BRAND.ink};">${escapeHtml(inv.title)}</p>` +
          descBlock +
          detailTable(receiptRows) +
          para(`Please keep this email as your receipt. If you have any questions, simply reply to this email and we'll be happy to help.`) +
          para(`<strong>Orlando Event Venue</strong>`),
        );

      const customerHTML = sanitizeForSmtp(emailShell({
        title: "Payment Confirmation",
        preview: `Thank you for your payment of ${amtFormatted}. Invoice ${inv.invoice_number} is now paid.`,
        body: customerBody,
      }));

      step = "customer receipt";
      await smtpClient.send({
        from: `"Orlando Event Venue" <${gmailUser}>`,
        to: inv.customer_email,
        subject: `Payment Confirmation: ${inv.invoice_number} | Orlando Event Venue`,
        content: `Thank you for your payment of ${amtFormatted} for "${inv.title}". Invoice ${inv.invoice_number} is now paid.`,
        html: customerHTML,
      });

      // Both sends are done: a close error must not report the receipt as unsent
      // (the office would send a second one by hand).
      try {
        await smtpClient.close();
      } catch (e) {
        console.warn("SMTP close failed after sending:", invoiceId, e instanceof Error ? e.message : e);
      }
      console.log("Standalone invoice emails sent for:", invoiceId);
      return null;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("Error sending standalone invoice emails:", invoiceId, step, msg);
      return `${step} failed: ${msg}`.slice(0, 500);
    }
  }
}

/**
 * Agreed-fee invoices (credit X%, debit free): the payer says which card on
 * /pay and Stripe cannot enforce it, so compare with the card really used and
 * tell the office. Never changes the payment, never throws.
 */
async function alertIfWrongCardKind(
  inv: InvoiceRow, kind: unknown, paymentIntentId: string | null, chargedCents: number | null, amountCents: number,
): Promise<void> {
  if ((kind !== "credit" && kind !== "debit") || !paymentIntentId) return;
  try {
    // The invoice is already marked paid, so Stripe will not resend this event: retry here.
    const readIntent = () => stripe.paymentIntents.retrieve(paymentIntentId, { expand: ["latest_charge"] });
    const pi = await readIntent().catch(readIntent).catch(readIntent);
    // deno-lint-ignore no-explicit-any
    const funding = (pi.latest_charge as any)?.payment_method_details?.card?.funding;
    const wrong = cardKindMismatch(kind, funding);
    if (!wrong) return;
    const fee = `$${(Math.max(0, (chargedCents ?? amountCents) - amountCents) / 100).toFixed(2)}`;
    await sendOfficeInvoiceNotice(
      wrong === "debit_paid_as_credit"
        ? `Fee to refund on ${inv.invoice_number}: paid with a ${funding} card`
        : `Credit card used without the fee on ${inv.invoice_number}`,
      [
        wrong === "debit_paid_as_credit"
          ? `${inv.customer_name || inv.customer_email} picked credit card for invoice ${inv.invoice_number} but paid with a ${funding} card, so the ${fee} card fee should not apply. Refund ${fee} in Stripe with reverse transfer so the 20% split of it comes back too.`
          : `${inv.customer_name || inv.customer_email} picked debit card (no fee) for invoice ${inv.invoice_number} but paid with a credit card. The credit card fee was not charged.`,
        "The invoice is paid and the receipt went out as usual.",
        `Stripe payment: ${paymentIntentId}`,
      ],
    );
  } catch (e) {
    console.error(`[standalone-invoice] could not check the card kind of ${paymentIntentId}`, e);
  }
}

async function handleStandaloneInvoiceEvent(event: Stripe.Event): Promise<Response> {
  const ok = (extra: Record<string, unknown> = {}) =>
    new Response(JSON.stringify({ received: true, ...extra }), {
      headers: { "Content-Type": "application/json" },
      status: 200,
    });

  const isIntentEvent = event.type.startsWith("payment_intent.");
  // deno-lint-ignore no-explicit-any
  const obj = event.data.object as any;
  const invoiceId: string | undefined = obj.metadata?.invoice_id;
  if (!invoiceId) {
    console.error("MISSING_INVOICE_ID in standalone_invoice event", event.type, event.id);
    return new Response("No invoice_id", { status: 400 });
  }

  let action: InvoiceWebhookAction = isIntentEvent
    ? (event.type === "payment_intent.succeeded" ? "mark_paid" : "mark_failed")
    : invoiceWebhookAction(event.type, obj.payment_status);
  if (action === "ignore") {
    console.log(`[standalone-invoice] ${event.type} (${obj.payment_status}) ignored for ${invoiceId}`);
    return ok({ skipped: "no_action" });
  }

  const paymentIntentId: string | null = isIntentEvent ? obj.id : (obj.payment_intent as string | null) ?? null;
  const paidVia: PayMethod = isIntentEvent
    ? (sessionPayMethod(obj.payment_method_types) ?? "us_bank_account")
    : (sessionPayMethod(obj.payment_method_types) ?? parsePayMethod(obj.metadata?.pay_method) ?? "card");
  const amountTotalCents: number | null = isIntentEvent ? (obj.amount ?? null) : (obj.amount_total ?? null);

  // ACH started: trust the intent, not the event order. A completed event
  // delivered late (after the debit already failed or cleared) must not park
  // the invoice in processing forever.
  if (action === "mark_processing" && paymentIntentId) {
    let piStatus: string | null = null;
    try {
      piStatus = (await stripe.paymentIntents.retrieve(paymentIntentId)).status;
    } catch (e) {
      console.error(`[standalone-invoice] could not read intent ${paymentIntentId}`, e);
      return new Response("Stripe read failed", { status: 500 });
    }
    if (piStatus === "succeeded") action = "mark_paid";
    else if (piStatus !== "processing" && piStatus !== "requires_action") {
      console.warn(`[standalone-invoice] ${invoiceId}: completed but intent is ${piStatus}; not moved to processing`);
      return ok({ skipped: `intent_${piStatus}` });
    }
  }

  console.log(`Processing standalone invoice ${action}: ${invoiceId} (${event.type}, ${paidVia})`);
  const db = createClient(supabaseUrl, supabaseServiceKey);

  // Done = this event's transition is already on the row (or can no longer apply).
  const isDone = (inv: InvoiceRow | null): boolean => {
    if (!inv) return false;
    if (action === "mark_paid") return !!inv.paid_at;
    if (action === "mark_processing") return !!inv.paid_at || inv.payment_status === "processing";
    // mark_failed: nothing left to undo unless still processing on this intent.
    return !(inv.payment_status === "processing" && !inv.paid_at &&
      (!paymentIntentId || inv.stripe_payment_intent_id === paymentIntentId));
  };

  // [IDEMPOTENCY CLAIM] stripe_event_log.event_id is UNIQUE, so inserting
  // it up front lets the database settle who processes this event. Two
  // concurrent deliveries of the same event used to both clear the
  // `paid_at` check below and send the customer two receipts; only one can
  // win this insert. The log row is removed again if processing fails, so
  // Stripe's retry can still get through.
  const { error: claimError } = await db
    .from("stripe_event_log")
    .insert({
      event_id: event.id,
      event_type: event.type,
      metadata: {
        payment_type: "standalone_invoice",
        invoice_id: invoiceId,
        amount_cents: amountTotalCents,
        pay_method: paidVia,
        action,
      },
    });

  if (claimError) {
    // 23505 = unique_violation: another delivery already claimed it.
    if (claimError.code === "23505") {
      // A claim on its own does not prove the work finished — the isolate
      // may have died between claiming and updating the invoice. Answer
      // 200 (stop retrying) only if the transition is on the row; otherwise
      // 500 so Stripe delivers again and the payment is not stranded.
      const { data: claimedInvoice, error: claimedReadError } = await db
        .from("invoices")
        .select(INVOICE_READ_COLUMNS)
        .eq("id", invoiceId)
        .single();
      if (claimedReadError) {
        console.error(`Could not confirm invoice ${invoiceId} after a duplicate claim:`, claimedReadError);
        return new Response("Database error", { status: 500 });
      }
      if (!isDone(claimedInvoice)) {
        // A stale claim (worker died mid-flight) is released so the next
        // Stripe retry can claim it; the conditional updates keep that retry
        // from repeating a transition that did commit. Same rule as bookings.
        const { data: claimRow } = await db
          .from("stripe_event_log")
          .select("processed_at")
          .eq("event_id", event.id)
          .maybeSingle();
        const claimedAt = claimRow?.processed_at ? Date.parse(claimRow.processed_at) : NaN;
        if (Number.isFinite(claimedAt) && Date.now() - claimedAt > STALE_CLAIM_MS) {
          const { error: staleDeleteError } = await db
            .from("stripe_event_log")
            .delete()
            .eq("event_id", event.id)
            .eq("processed_at", claimRow!.processed_at);
          if (staleDeleteError) console.error(`Could not release stale claim ${event.id}:`, staleDeleteError);
          else console.warn(`[STALE_CLAIM_RELEASED] ${event.id}`);
        }
        console.error(`[IDEMPOTENT_RETRY] Event ${event.id} was claimed but invoice ${invoiceId} is unfinished; asking Stripe to retry`);
        return new Response("Claimed but unfinished", { status: 500 });
      }
      console.log(`[IDEMPOTENT_SKIP] Event ${event.id} already processed`);
      return ok({ skipped: "already_processed" });
    }
    console.error("Error claiming stripe event for standalone invoice:", claimError);
    return new Response("Database error", { status: 500 });
  }

  const releaseEventClaim = async () => {
    const { error: releaseError } = await db.from("stripe_event_log").delete().eq("event_id", event.id);
    if (releaseError) console.error(`Could not release event claim ${event.id}:`, releaseError);
  };

  const { data: inv, error: readError } = await db
    .from("invoices")
    .select(INVOICE_READ_COLUMNS)
    .eq("id", invoiceId)
    .single();
  // A failed read used to fall through: the invoice was marked paid and
  // both emails were skipped (they are guarded on this row), leaving a paid
  // invoice with no receipt and, now that the event is claimed, no retry.
  if (readError || !inv) {
    console.error(`Could not read standalone invoice ${invoiceId}:`, readError);
    await releaseEventClaim();
    return new Response("Database error", { status: 500 });
  }

  // What Stripe actually charged, and the fee inside it, for this method.
  const amountCents = Math.round(Number(inv.amount) * 100);
  const chargedCents = amountTotalCents ?? null;
  const feeFields = chargedCents != null && chargedCents >= amountCents
    ? {
      total_charged: chargedCents / 100,
      processing_fee: (chargedCents - amountCents) / 100,
      processing_fee_pct: paidVia === "us_bank_account"
        ? sessionAchFeePct(obj.metadata?.fee_pct, inv.processing_fee_pct)
        // Agreed-fee invoice: the % this session charged (debit = 0).
        : obj.metadata?.card_kind && Number.isFinite(Number(obj.metadata.fee_pct ?? NaN))
          ? Number(obj.metadata.fee_pct)
          : Number(inv.card_fee_pct ?? inv.processing_fee_pct ?? 3.5),
    }
    : {};

  if (action === "mark_processing") {
    if (isDone(inv)) {
      console.log(`[standalone-invoice] ${invoiceId} already ${inv.paid_at ? "paid" : "processing"}`);
      return ok({ skipped: "duplicate" });
    }
    const { data: moved, error: moveError } = await db
      .from("invoices")
      .update({
        payment_status: "processing",
        ach_processing_at: new Date().toISOString(),
        ach_failed_at: null,
        ach_failure_reason: null,
        stripe_payment_intent_id: paymentIntentId,
        ...feeFields,
      })
      .eq("id", invoiceId)
      .is("paid_at", null)
      .in("payment_status", ["pending", "expired"])
      .select("id");
    if (moveError) {
      console.error("Error marking standalone invoice processing:", moveError);
      await releaseEventClaim();
      return new Response("Database error", { status: 500 });
    }
    if (!moved?.length) {
      // Paid already (success arrived first), voided, or changed: nothing to do.
      console.warn(`[standalone-invoice] ${invoiceId} not moved to processing (status ${inv.payment_status})`);
      return ok({ skipped: "state_changed" });
    }
    const total = chargedCents != null ? `$${(chargedCents / 100).toFixed(2)}` : "";
    await sendOfficeInvoiceNotice(
      `ACH payment started: ${inv.invoice_number} ${total}`.trim(),
      [
        `${inv.customer_name || inv.customer_email} started a bank transfer (ACH) for invoice ${inv.invoice_number} (${inv.title}) ${total}.`,
        "It is NOT paid yet. ACH usually takes about 4 business days (longer if the bank asks to verify with micro-deposits). The invoice shows \"ACH processing\" in OEV Admin and becomes paid (with the customer's receipt) only when Stripe confirms.",
        "If the bank rejects it, the invoice goes back to unpaid and you will get another email.",
        `Stripe payment: ${paymentIntentId ?? "n/a"}`,
      ],
    );
    console.log("Standalone invoice marked processing (ACH):", invoiceId);
    return ok();
  }

  if (action === "mark_failed") {
    if (isDone(inv)) {
      console.log(`[standalone-invoice] ${invoiceId} failure ignored (status ${inv.payment_status})`);
      return ok({ skipped: "not_processing" });
    }
    let reason = "The bank did not accept the transfer.";
    try {
      const pi = isIntentEvent
        ? obj
        : (paymentIntentId ? await stripe.paymentIntents.retrieve(paymentIntentId) : null);
      const msg = pi?.last_payment_error?.message || pi?.cancellation_reason;
      if (msg) reason = String(msg).slice(0, 500);
    } catch (e) {
      console.warn("[standalone-invoice] could not read failure reason", e);
    }
    let failQuery = db
      .from("invoices")
      .update({
        // Back to payable: the /pay link opens a fresh checkout.
        payment_status: "pending",
        stripe_session_id: null,
        ach_failed_at: new Date().toISOString(),
        ach_failure_reason: reason,
      })
      .eq("id", invoiceId)
      .is("paid_at", null)
      .eq("payment_status", "processing");
    if (paymentIntentId) failQuery = failQuery.eq("stripe_payment_intent_id", paymentIntentId);
    const { data: failed, error: failError } = await failQuery.select("id");
    if (failError) {
      console.error("Error marking standalone invoice ACH failure:", failError);
      await releaseEventClaim();
      return new Response("Database error", { status: 500 });
    }
    if (!failed?.length) return ok({ skipped: "state_changed" });
    const payLink = `${getFrontendUrl().replace(/\/+$/, "")}/pay/${encodeURIComponent(inv.invoice_number)}`;
    await sendOfficeInvoiceNotice(
      `ACH payment FAILED: ${inv.invoice_number}`,
      [
        `The bank transfer (ACH) for invoice ${inv.invoice_number} (${inv.title}) from ${inv.customer_name || inv.customer_email} failed.`,
        `Reason from Stripe: ${reason}`,
        `The invoice is unpaid again. The customer's pay link still works: ${payLink}`,
        "Please contact the customer. Nothing was charged.",
        `Stripe payment: ${paymentIntentId ?? "n/a"}`,
      ],
    );
    console.log("Standalone invoice ACH failed, back to pending:", invoiceId);
    return ok();
  }

  // mark_paid
  // Paid already by a DIFFERENT payment (old tab, orphan session): the
  // customer was charged twice. Tell the office so someone refunds it.
  // Also when it was paid with no Stripe payment at all (offline or from a
  // lease deposit): any Stripe payment that clears afterwards is a second one.
  const alertIfSecondPayment = async (
    storedIntent: string | null | undefined,
    offlineMethod: string | null | undefined = inv.paid_offline_method,
  ) => {
    const paidOffline = !storedIntent && Boolean(offlineMethod);
    if (!paymentIntentId || (!storedIntent && !paidOffline) || storedIntent === paymentIntentId) return;
    const total = chargedCents != null ? `$${(chargedCents / 100).toFixed(2)}` : "";
    await sendOfficeInvoiceNotice(
      `DUPLICATE payment on ${inv.invoice_number}: refund needed`,
      [
        paidOffline
          ? `Invoice ${inv.invoice_number} (${inv.title}) was already paid ${offlineMethod === "deposit" ? "from the lease deposit" : `offline (${offlineMethod})`}.`
          : `Invoice ${inv.invoice_number} (${inv.title}) was already paid (Stripe ${storedIntent}).`,
        `A second payment ${total} just cleared: Stripe ${paymentIntentId} (${paidVia === "us_bank_account" ? "ACH" : "card"}).`,
        "Refund the second payment in Stripe with reverse transfer so the 20% split comes back too.",
      ],
    );
  };
  if (inv.paid_at) {
    console.log("Standalone invoice already paid, skipping duplicate");
    await alertIfSecondPayment(inv.stripe_payment_intent_id);
    return ok({ skipped: "duplicate" });
  }

  // Conditional on paid_at so two different events (completed + a late
  // async success) can never both send receipts.
  const { data: paidRows, error: standaloneUpdateError } = await db
    .from("invoices")
    .update({
      payment_status: "paid",
      paid_at: new Date().toISOString(),
      stripe_payment_intent_id: paymentIntentId,
      paid_via: paidVia,
      // Cleared once the receipt goes out. If the worker dies before that, the
      // invoice keeps this and OEV Admin shows "Receipt not sent".
      receipt_error: RECEIPT_PENDING,
      receipt_sent_at: null,
      ...feeFields,
    })
    .eq("id", invoiceId)
    .is("paid_at", null)
    .select("id");

  if (standaloneUpdateError) {
    console.error("Error updating standalone invoice:", standaloneUpdateError);
    // Hand the event back so Stripe's retry can process it.
    await releaseEventClaim();
    return new Response("Database error", { status: 500 });
  }
  if (!paidRows?.length) {
    console.log("Standalone invoice paid by another event meanwhile, skipping receipts");
    const { data: winner } = await db
      .from("invoices").select("stripe_payment_intent_id, paid_offline_method").eq("id", invoiceId).maybeSingle();
    await alertIfSecondPayment(winner?.stripe_payment_intent_id, winner?.paid_offline_method);
    return ok({ skipped: "duplicate" });
  }

  console.log("Standalone invoice marked as paid:", invoiceId, paidVia);
  const amountPaid = (chargedCents ?? 0) / 100;
  const receiptError = await sendStandaloneInvoicePaidEmails({ ...inv, ...feeFields }, invoiceId, amountPaid, paidVia);
  // Paid stays paid either way; this only tells the office whether the
  // customer got a receipt (OEV Admin shows "Receipt not sent").
  const { error: receiptMarkError } = await db
    .from("invoices")
    .update(receiptError
      ? { receipt_error: receiptError, receipt_sent_at: null }
      : { receipt_error: null, receipt_sent_at: new Date().toISOString() })
    .eq("id", invoiceId);
  if (receiptMarkError) console.error(`Could not record receipt result for ${invoiceId}:`, receiptMarkError);
  if (receiptError) {
    // SMTP may be down for this too, but a bad customer address is the
    // common case and the office notice goes to our own inbox.
    await sendOfficeInvoiceNotice(
      `Receipt NOT sent: ${inv.invoice_number}`,
      [
        `Invoice ${inv.invoice_number} (${inv.title}) is paid, but the customer's receipt did not go out.`,
        `Reason: ${receiptError}`,
        `Customer: ${inv.customer_name || ""} ${inv.customer_email || ""}`.trim(),
        "Send the customer a receipt by hand. The invoice shows \"Receipt not sent\" in OEV Admin.",
      ],
    );
  }

  await alertIfWrongCardKind(inv, obj.metadata?.card_kind, paymentIntentId, chargedCents, amountCents);

  // The event was already logged as the idempotency claim above.
  console.log(`[STRIPE_EVENT_LOGGED] standalone_invoice ${event.id} for invoice ${invoiceId}`);
  return ok();
}

// "Check with Stripe" (OEV Admin, through manage-invoice) for an invoice stuck
// in ACH processing: a missed or never-subscribed event would leave it there
// forever. The caller sends ONLY an invoice id, with the service-role key; the
// payment state comes from Stripe's API, never from the request, and runs
// through the same handler (claim, conditional updates, receipts) as a real
// event. Second click = same synthetic event id = already processed.
function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function handleAchSyncRequest(req: Request): Promise<Response> {
  const reply = (body: Record<string, unknown>, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const auth = req.headers.get("Authorization") ?? "";
  if (!sameSecret(auth, `Bearer ${supabaseServiceKey}`)) return reply({ error: "Unauthorized" }, 401);

  const body = await req.json().catch(() => ({}));
  const invoiceId = String(body?.invoice_id ?? "");
  if (!invoiceId) return reply({ error: "invoice_id is required" }, 400);

  const db = createClient(supabaseUrl, supabaseServiceKey);
  const readState = async () => {
    const { data, error } = await db
      .from("invoices")
      .select("payment_status, paid_at, stripe_payment_intent_id, stripe_session_id, ach_failure_reason")
      .eq("id", invoiceId)
      .maybeSingle();
    if (error) throw new Error(`Could not read the invoice: ${error.message}`);
    return data;
  };

  const inv = await readState();
  if (!inv) return reply({ error: "Invoice not found" }, 404);
  if (inv.paid_at || inv.payment_status !== "processing") {
    return reply({ ok: true, state: inv.paid_at ? "paid" : inv.payment_status, changed: false });
  }

  let intentId: string | null = inv.stripe_payment_intent_id ?? null;
  const intentFromSession = !intentId;
  if (!intentId && inv.stripe_session_id) {
    const session = await stripe.checkout.sessions.retrieve(inv.stripe_session_id);
    intentId = (session.payment_intent as string | null) ?? null;
  }
  if (!intentId) return reply({ error: "No Stripe payment is linked to this invoice; check it in the Stripe dashboard." }, 409);

  const pi = await stripe.paymentIntents.retrieve(intentId);
  if (pi.metadata?.invoice_id !== invoiceId || pi.metadata?.payment_type !== "standalone_invoice") {
    return reply({ error: `Stripe payment ${intentId} does not belong to this invoice; nothing was changed.` }, 409);
  }

  // The failure update matches on the stored intent; store it first so a
  // bounced debit can move the invoice back to unpaid.
  if (intentFromSession) {
    const { error: linkError } = await db
      .from("invoices")
      .update({ stripe_payment_intent_id: pi.id })
      .eq("id", invoiceId)
      .eq("payment_status", "processing")
      .is("stripe_payment_intent_id", null);
    if (linkError) return reply({ error: `Could not link the Stripe payment: ${linkError.message}` }, 500);
  }

  const eventType = achSyncEventType(pi.status);
  if (!eventType) {
    return reply({
      ok: true,
      state: "processing",
      stripe_status: pi.status,
      changed: false,
      note: pi.status === "requires_action"
        ? "The customer still has to verify the bank account (micro-deposits)."
        : "The bank has not settled it yet.",
    });
  }

  const synthetic = {
    id: `admin_sync:${pi.id}:${pi.status}`,
    type: eventType,
    data: { object: pi },
  } as unknown as Stripe.Event;
  const res = await handleStandaloneInvoiceEvent(synthetic);
  if (!res.ok) return reply({ error: `Could not apply Stripe's result (${res.status}). Try again.` }, 502);

  const after = await readState();
  return reply({
    ok: true,
    state: after?.paid_at ? "paid" : after?.payment_status,
    stripe_status: pi.status,
    changed: after?.payment_status !== "processing",
    failure_reason: after?.paid_at ? null : after?.ach_failure_reason ?? null,
  });
}

serve(withBuild(async (req) => {
  if (req.headers.get("x-oev-ach-sync") === "1") {
    try {
      return await handleAchSyncRequest(req);
    } catch (e) {
      console.error("[ach-sync]", e);
      return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Internal error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  const signature = req.headers.get("stripe-signature");
  const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");

  if (!signature) {
    console.error("No Stripe signature found");
    return new Response("No signature", { status: 400 });
  }

  if (!webhookSecret) {
    console.error("No webhook secret configured");
    return new Response("Webhook secret not configured", { status: 500 });
  }

  let releaseBookingEventClaim: (() => Promise<void>) | null = null;
  let markBookingEventClaimCompleted: () => Promise<void> = async () => {};
  // Once a claim is final, drop the release callback so a later throw cannot
  // delete a claim whose payment transition already committed.
  const finishBookingEventClaim = async () => {
    releaseBookingEventClaim = null;
    await markBookingEventClaimCompleted();
  };

  try {
    const body = await req.text();
    
    const event = await stripe.webhooks.constructEventAsync(
      body,
      signature,
      webhookSecret
    );

    console.log("STRIPE_EVENT:", JSON.stringify({
      type: event.type,
      livemode: event.livemode,
      id: event.id,
    }));

    // Standalone invoices: card, ACH started / cleared / failed.
    if (isStandaloneInvoiceEvent(event)) {
      return await handleStandaloneInvoiceEvent(event);
    }

    if (event.type === "checkout.session.completed") {
      const session = event.data.object;
      const bookingId = session.metadata?.booking_id || session.metadata?.bookingId || session.client_reference_id;
      const explicitPaymentType = session.metadata?.payment_type || session.metadata?.paymentType;
      const sessionAdConsent = session.metadata?.ad_consent === "false"
        ? false
        : session.metadata?.ad_consent === "true"
          ? true
          : null;
      // Preserve the legacy business fallback, but never infer a Meta Purchase.
      const paymentType = explicitPaymentType || "deposit";

      // Extract payment details for internal email
      const amountPaid = ((session.amount_total as number) ?? 0) / 100;
      const currency = session.currency || "usd";
      const sessionId = session.id;
      const paymentIntentId = session.payment_intent as string | null;

      console.log("CHECKOUT_SESSION:", JSON.stringify({
        eventId: event.id,
        bookingId,
        paymentType,
        sessionId,
      }));

      // Standalone invoices (no booking_id) are handled by
      // handleStandaloneInvoiceEvent before this block.

      if (!bookingId) {
        console.error("MISSING_BOOKING_ID:", JSON.stringify({ eventId: event.id, sessionId }));
        return new Response("No booking_id", { status: 400 });
      }

      console.log(`Processing ${paymentType} payment for booking:`, bookingId);

      const supabase = createClient(supabaseUrl, supabaseServiceKey);

      // Claim before any booking mutation or side effect. The UNIQUE event_id
      // lets exactly one concurrent Stripe delivery proceed. The claim starts as
      // claim_state "processing" and becomes "completed" only on a finished
      // path, so an isolate killed mid-flight cannot turn every Stripe retry
      // into a 200 for a payment that was never recorded. Rows written before
      // claim_state existed were inserted after processing and count as done.
      const claimMetadata = { payment_type: paymentType, amount_cents: session.amount_total };
      const { error: claimError } = await supabase
        .from("stripe_event_log")
        .insert({
          event_id: event.id,
          event_type: event.type,
          booking_id: bookingId,
          metadata: { ...claimMetadata, claim_state: "processing" },
        });
      if (claimError) {
        if (claimError.code !== "23505") {
          console.error("Error claiming Stripe event:", claimError);
          return new Response("Database error", { status: 500 });
        }
        const { data: existingClaim, error: existingClaimError } = await supabase
          .from("stripe_event_log")
          .select("processed_at, metadata")
          .eq("event_id", event.id)
          .maybeSingle();
        if (existingClaimError) {
          console.error("Error reading Stripe event claim:", existingClaimError);
          return new Response("Database error", { status: 500 });
        }
        const claimState = (existingClaim?.metadata as { claim_state?: string } | null)?.claim_state;
        if (!existingClaim || claimState === undefined || claimState === "completed") {
          console.log(`[IDEMPOTENT_SKIP] Event ${event.id} already processed`);
          return new Response(
            JSON.stringify({ received: true, skipped: "already_processed" }),
            { headers: { "Content-Type": "application/json" }, status: 200 },
          );
        }
        // Unfinished claim. A stale one (worker died) is released so the next
        // Stripe retry can claim it; the conditional paid_at updates below keep
        // that retry from repeating a payment transition that did commit.
        const claimedAt = existingClaim.processed_at ? Date.parse(existingClaim.processed_at) : NaN;
        if (Number.isFinite(claimedAt) && Date.now() - claimedAt > STALE_CLAIM_MS) {
          const { error: staleDeleteError } = await supabase
            .from("stripe_event_log")
            .delete()
            .eq("event_id", event.id)
            .eq("processed_at", existingClaim.processed_at);
          if (staleDeleteError) console.error(`Could not release stale claim ${event.id}:`, staleDeleteError);
          else console.warn(`[STALE_CLAIM_RELEASED] ${event.id}`);
        }
        return new Response("Event processing in progress", { status: 500 });
      }
      markBookingEventClaimCompleted = async () => {
        const { error: completeError } = await supabase
          .from("stripe_event_log")
          .update({ metadata: { ...claimMetadata, claim_state: "completed" } })
          .eq("event_id", event.id);
        if (completeError) console.error(`Could not complete event claim ${event.id}:`, completeError);
      };
      releaseBookingEventClaim = async () => {
        const { error: releaseError } = await supabase
          .from("stripe_event_log")
          .delete()
          .eq("event_id", event.id);
        if (releaseError) console.error(`Could not release event claim ${event.id}:`, releaseError);
      };

      // [POLICY GUARD] Check if payment processing is required for this booking
      const { data: bookingWithPolicy, error: policyError } = await supabase
        .from("bookings")
        .select("booking_origin, booking_policies(*)")
        .eq("id", bookingId)
        .single();

      // Extract policy (may be array or object depending on Supabase version)
      const policy = bookingWithPolicy?.booking_policies 
        ? (Array.isArray(bookingWithPolicy.booking_policies) 
            ? bookingWithPolicy.booking_policies[0] 
            : bookingWithPolicy.booking_policies)
        : null;

      if (policyError) {
        console.error("Error fetching booking policy:", policyError);
      } else if (policy?.requires_payment === false && paymentType !== "addon_invoice") {
        // The no-payment policy covers the booking's deposit/balance flow only.
        // An add-on Checkout the office sent on an internal/external booking is
        // a real charge and must be recorded below (Codex review, 86e40ach2):
        // skipping it here completed the Stripe claim and lost the payment.
        console.log(
          `[POLICY_SKIP] Payment processing skipped ` +
          `(booking: ${bookingId}, origin: ${bookingWithPolicy.booking_origin}, ` +
          `policy: ${policy.policy_name})`
        );
        
        // Manual/admin and external no-payment bookings stop here and never
        // reach the Stripe-deposit-only Meta Purchase below.
        await finishBookingEventClaim();
        return new Response(
          JSON.stringify({ received: true, skipped: "policy" }), 
          {
            headers: { "Content-Type": "application/json" },
            status: 200,
          }
        );
      }

      if (paymentType === "addon_invoice") {
        const invoiceId = session.metadata?.invoice_id;
        console.log(`Processing addon invoice payment: ${invoiceId}`);

        if (!invoiceId) {
          console.error("MISSING_INVOICE_ID in addon_invoice payment");
          if (releaseBookingEventClaim) await releaseBookingEventClaim();
          return new Response("No invoice_id", { status: 400 });
        }

        const { data: claimedInvoice, error: invoiceUpdateError } = await supabase
          .from("booking_addon_invoices")
          .update({
            payment_status: "paid",
            paid_at: new Date().toISOString(),
            stripe_payment_intent_id: paymentIntentId,
          })
          .eq("id", invoiceId)
          .is("paid_at", null)
          .select("id")
          .maybeSingle();

        if (invoiceUpdateError) {
          console.error("Error updating addon invoice:", invoiceUpdateError);
          if (releaseBookingEventClaim) await releaseBookingEventClaim();
          return new Response("Database error", { status: 500 });
        }
        // Codex review (86e40ach2): a previous attempt may have marked the
        // invoice paid and died (or failed) before writing its revenue. Only a
        // duplicate whose revenue exists is skipped; otherwise reconcile.
        let reconcileOnly = false;
        if (!claimedInvoice) {
          const { count: existingRevenue, error: revenueCheckError } = await supabase
            .from("booking_revenue_items")
            .select("id", { count: "exact", head: true })
            .eq("payment_split", "addon")
            .eq("metadata->>addon_invoice_id", invoiceId);
          if (revenueCheckError) {
            console.error("Could not check add-on revenue on duplicate:", revenueCheckError);
            if (releaseBookingEventClaim) await releaseBookingEventClaim();
            return new Response("Database error", { status: 500 });
          }
          if ((existingRevenue ?? 0) > 0) {
            console.log("Addon invoice already paid, skipping duplicate");
            await finishBookingEventClaim();
            return new Response(JSON.stringify({ received: true, skipped: "duplicate" }), {
              headers: { "Content-Type": "application/json" },
              status: 200,
            });
          }
          console.warn(`[ADDON_REVENUE_RECONCILE] invoice ${invoiceId} paid without revenue lines; writing them now`);
          reconcileOnly = true;
        }

        console.log("Addon invoice marked as paid:", invoiceId);

        // Fetch the paid invoice to handle bar service propagation
        const { data: paidInvoice, error: paidInvoiceError } = await supabase
          .from("booking_addon_invoices")
          .select("*")
          .eq("id", invoiceId)
          .single();
        if (paidInvoiceError) {
          // Without the invoice row no revenue line can be built. Leave the
          // same visible trail as a failed insert so it is not lost (S-5).
          console.error("[ADDON_REVENUE_WRITE_FAILED] could not read paid addon invoice:", paidInvoiceError);
          if (bookingId) {
            const { error: readFailEventError } = await supabase.from("booking_events").insert({
              booking_id: bookingId,
              event_type: "addon_revenue_write_failed",
              channel: "stripe",
              metadata: {
                invoice_id: invoiceId,
                session_id: sessionId,
                error: `could not read paid add-on invoice: ${paidInvoiceError.message ?? String(paidInvoiceError)}`,
              },
            });
            if (readFailEventError) {
              console.error("Could not record addon_revenue_write_failed event:", readFailEventError);
            }
          }
          // Retryable: the next Stripe retry reconciles (duplicate path above).
          if (releaseBookingEventClaim) await releaseBookingEventClaim();
          return new Response("Could not read paid add-on invoice", { status: 500 });
        }

        // Revenue lines for this add-on are collected and written in ONE insert
        // below, so they land together or not at all. The invoice is already
        // marked paid at this point and a Stripe retry would be answered as a
        // duplicate, so a failed write must be recorded where the office sees
        // it (booking_events), not only in the function log (S-5, 86e40ach2).
        const addonRevenueRows: Record<string, unknown>[] = [];
        // M-32 (86e40ach2): links created after this release store the exact
        // lines charged; revenue is written from them. Older links fall back
        // to the stored columns (without the old $75 setup / double count).
        const storedLines = (paidInvoice as { line_items?: unknown } | null)?.line_items;
        const chargedLines = Array.isArray(storedLines) && storedLines.length > 0
          ? (storedLines as Array<{ cat: string; type: string; amount: number; qty?: number; unit?: number; label: string }>)
          : null;

        // If this add-on includes Bar Service, propagate to booking + insert revenue item
        const aiBarPackage = (paidInvoice as { bar_package?: string } | null)?.bar_package;
        const aiBarSubtotal = Number((paidInvoice as { bar_subtotal?: number } | null)?.bar_subtotal ?? 0);
        if (aiBarPackage && aiBarPackage !== "none" && aiBarSubtotal > 0 && bookingId) {
          const aiBarGuestCount = (paidInvoice as { bar_guest_count?: number } | null)?.bar_guest_count ?? null;
          const aiBarRate = Number((paidInvoice as { bar_rate_per_guest?: number } | null)?.bar_rate_per_guest ?? 0);
          const aiBarLabel = (paidInvoice as { bar_package_label?: string } | null)?.bar_package_label ?? null;

          const { error: barUpdateError } = await supabase
            .from("bookings")
            .update({
              bar_package: aiBarPackage,
              bar_package_label: aiBarLabel,
              bar_guest_count: aiBarGuestCount,
              bar_rate_per_guest: aiBarRate,
              bar_subtotal: aiBarSubtotal,
              beer_wine_service: aiBarPackage === "house_beer_wine" ? true : undefined,
            })
            .eq("id", bookingId);

          if (barUpdateError) {
            console.error("Error propagating bar service to booking:", barUpdateError);
          } else {
            console.log("Bar service propagated to booking:", bookingId, aiBarPackage);
          }

          // Insert a single bar_service revenue line for the add-on payment
          // (80/20 Stripe Connect split was already applied at checkout)
          const paymentDate = orlandoDate(new Date(event.created * 1000));
          if (!chargedLines) addonRevenueRows.push({
            booking_id: bookingId,
            item_category: "bar_service",
            item_type: aiBarPackage,
            amount: aiBarSubtotal,
            quantity: aiBarGuestCount,
            unit_price: aiBarRate,
            payment_date: paymentDate,
            payment_split: "addon",
            description: `Bar Service: ${aiBarLabel || aiBarPackage} (Add-on, paid in full)`,
            metadata: {
              source: "addon_invoice",
              addon_invoice_id: invoiceId,
              bar_package: aiBarPackage,
              bar_package_label: aiBarLabel,
              guest_count: aiBarGuestCount,
              rate_per_guest: aiBarRate,
              split: "80_20",
            },
          });
        }

        // 2026-12 bar policy (1dfqjx6yzpd): bartender hours / Bar Setup bought
        // with an add-on mark the booking so staffing requires a bartender and
        // payroll uses these hours. Only the service flags and the window move
        // to the booking; the money stays on the add-on invoice (its revenue
        // lines come from line_items below), so the booking total is untouched.
        const aiBartenderStart = (paidInvoice as { bartender_start_time?: string | null } | null)?.bartender_start_time ?? null;
        const aiBartenderEnd = (paidInvoice as { bartender_end_time?: string | null } | null)?.bartender_end_time ?? null;
        const aiBarSetup = (paidInvoice as { bar_setup?: boolean } | null)?.bar_setup === true;
        // Never overwrite a bartender window or Bar Setup the booking already
        // has: those are priced in its total (create-addon-invoice refuses to
        // sell them again; a link created before the booking got them is
        // flagged for the office instead).
        const flagProblem = async (eventType: string, subject: string, detail: string) => {
          const { error: evErr } = await supabase.from("booking_events").insert({
            booking_id: bookingId,
            event_type: eventType,
            channel: "stripe",
            metadata: { invoice_id: invoiceId, session_id: sessionId, detail },
          });
          if (evErr) console.error(`Could not record ${eventType} event:`, evErr);
          try {
            await sendBillingAlert(subject, [
              ["Booking", String(bookingId)],
              ["Add-on invoice", String(invoiceId)],
              ["Stripe session", String(sessionId)],
              ["Detail", detail],
            ]);
          } catch (alertErr) {
            console.error(`Could not send billing alert for ${eventType}:`, alertErr);
          }
        };
        if (bookingId && aiBartenderStart && aiBartenderEnd) {
          const { data: btRows, error: btError } = await supabase
            .from("bookings")
            .update({ alcohol_served: true, bartender_start_time: aiBartenderStart, bartender_end_time: aiBartenderEnd })
            .eq("id", bookingId)
            .eq("alcohol_served", false)
            .select("id");
          if (btError) {
            console.error("Error propagating bartender hours to booking:", btError);
            await flagProblem("addon_bar_propagation_failed", `Add-on bartender hours not copied to booking ${bookingId}`,
              `The guest paid for bartender hours (${aiBartenderStart}-${aiBartenderEnd}) but the booking was not updated: ${btError.message ?? String(btError)}. Set them with Edit services so staffing and payroll see them.`);
          } else if (!btRows || btRows.length === 0) {
            await flagProblem("addon_bar_already_on_booking", `Possible double charge: bartender hours on ${bookingId}`,
              `The guest paid an add-on for bartender hours (${aiBartenderStart}-${aiBartenderEnd}) but the booking already had bartender hours in its total. The booking was not changed. Check whether to refund one of them.`);
          }
        }
        if (bookingId && aiBarSetup) {
          const { data: bsRows, error: bsError } = await supabase
            .from("bookings")
            .update({ bar_setup: true })
            .eq("id", bookingId)
            .eq("bar_setup", false)
            .select("id");
          if (bsError) {
            console.error("Error propagating Bar Setup to booking:", bsError);
            await flagProblem("addon_bar_propagation_failed", `Add-on Bar Setup not copied to booking ${bookingId}`,
              `The guest paid for Bar Setup but the booking was not updated: ${bsError.message ?? String(bsError)}.`);
          } else if (!bsRows || bsRows.length === 0) {
            await flagProblem("addon_bar_already_on_booking", `Possible double charge: Bar Setup on ${bookingId}`,
              "The guest paid an add-on for Bar Setup but the booking already had Bar Setup in its total. The booking was not changed. Check whether to refund one of them.");
          }
        }

        // Insert revenue line items for the rest of the add-on components
        // (production, setup_breakdown, tablecloths, misc/optional_services).
        // Each line is marked payment_split='addon' + metadata source='addon_invoice'
        // so reports can distinguish revenue paid AFTER the original reservation.
        // We do NOT mutate the booking's original fields — the add-on stays as its
        // own visible record (booking_addon_invoices + these revenue lines).
        if (paidInvoice && bookingId && chargedLines) {
          const paymentDate = orlandoDate(new Date(event.created * 1000));
          for (const line of chargedLines) {
            if (!(Number(line.amount) > 0)) continue;
            addonRevenueRows.push({
              booking_id: bookingId,
              item_category: line.cat,
              item_type: line.type,
              amount: Number(line.amount),
              quantity: line.qty ?? null,
              unit_price: line.unit ?? null,
              payment_date: paymentDate,
              payment_split: "addon",
              description: `${line.label} (Add-on, paid in full)`,
              metadata: { source: "addon_invoice", addon_invoice_id: invoiceId, split: "80_20" },
            });
          }
        } else if (paidInvoice && bookingId) {
          const inv = paidInvoice as Record<string, unknown>;
          const paymentDate = orlandoDate(new Date(event.created * 1000));
          const baseMeta = {
            source: "addon_invoice",
            addon_invoice_id: invoiceId,
            split: "80_20",
          };

          const aiPackage = (inv.package as string) || "none";
          const aiPackageCost = Number(inv.package_cost ?? 0);
          if (aiPackage !== "none" && aiPackageCost > 0) {
            const label =
              aiPackage === "basic" ? "Basic Production Package"
              : aiPackage === "led" ? "LED Production Package"
              : aiPackage === "workshop" ? "Workshop Production Package"
              : "Production Package";
            addonRevenueRows.push({
              booking_id: bookingId,
              item_category: "production",
              item_type: aiPackage,
              amount: aiPackageCost,
              payment_date: paymentDate,
              payment_split: "addon",
              description: `${label} (Add-on, paid in full)`,
              metadata: { ...baseMeta, package: aiPackage },
            });
          }

          const legacyTcQty = Number(inv.tablecloth_quantity ?? 0);
          const legacyTablecloth = inv.tablecloths === true && legacyTcQty > 0 ? Math.round((legacyTcQty * 5 + 25) * 100) / 100 : 0;
          const legacyRest = Math.round((Number(inv.total_amount ?? 0) - aiPackageCost - Number(inv.bar_subtotal ?? 0) - legacyTablecloth) * 100) / 100;
          if (inv.setup_breakdown === true && legacyRest > 0) {
            addonRevenueRows.push({
              booking_id: bookingId,
              item_category: "addon",
              item_type: "setup_breakdown",
              amount: legacyRest,
              payment_date: paymentDate,
              payment_split: "addon",
              description: "Setup & Breakdown Service (Add-on, paid in full)",
              metadata: baseMeta,
            });
          }

          const tcQty = legacyTcQty;
          if (inv.tablecloths === true && tcQty > 0) {
            const tcAmount = legacyTablecloth;
            addonRevenueRows.push({
              booking_id: bookingId,
              item_category: "addon",
              item_type: "tablecloth",
              amount: tcAmount,
              quantity: tcQty,
              unit_price: 5.00,
              payment_date: paymentDate,
              payment_split: "addon",
              description: `Tablecloth Rental x${tcQty} (Add-on, paid in full)`,
              metadata: baseMeta,
            });
          }

          // Anything else on the invoice total that is not setup (setup already
          // took the remainder above, so this never double counts).
          const miscAmount = inv.setup_breakdown === true ? 0 : legacyRest;
          if (miscAmount > 0) {
            addonRevenueRows.push({
              booking_id: bookingId,
              item_category: "addon",
              item_type: "misc",
              amount: miscAmount,
              payment_date: paymentDate,
              payment_split: "addon",
              description: "Additional Services (Add-on, paid in full)",
              metadata: baseMeta,
            });
          }
        }

        if (addonRevenueRows.length > 0 && bookingId) {
          const { error: addonRevenueError } = await supabase
            .from("booking_revenue_items")
            // Rows have different keys; missing ones take the column default
            // (quantity = 1) as the single-row inserts did, not NULL.
            .insert(addonRevenueRows, { defaultToNull: false });
          if (addonRevenueError) {
            console.error(
              `[ADDON_REVENUE_WRITE_FAILED] invoice ${invoiceId}: ${addonRevenueRows.length} line(s) not recorded`,
              addonRevenueError
            );
            const { error: failureEventError } = await supabase.from("booking_events").insert({
              booking_id: bookingId,
              event_type: "addon_revenue_write_failed",
              channel: "stripe",
              metadata: {
                invoice_id: invoiceId,
                session_id: sessionId,
                error: addonRevenueError.message ?? String(addonRevenueError),
                code: (addonRevenueError as { code?: string }).code ?? null,
                rows: addonRevenueRows,
              },
            });
            if (failureEventError) {
              console.error("Could not record addon_revenue_write_failed event:", failureEventError);
            }
            // Retryable: Stripe retries, the duplicate path reconciles.
            if (releaseBookingEventClaim) await releaseBookingEventClaim();
            return new Response("Add-on revenue not recorded", { status: 500 });
          }
        }

        if (reconcileOnly) {
          // Payment event, receipt and notifications already happened on the
          // first attempt (or will be visible from its failure event).
          await finishBookingEventClaim();
          return new Response(JSON.stringify({ received: true, reconciled: "addon_revenue" }), {
            headers: { "Content-Type": "application/json" },
            status: 200,
          });
        }

        // Log the event
        const { error: addonEventError } = await supabase.from("booking_events").insert({
          booking_id: bookingId,
          event_type: "addon_invoice_paid",
          channel: "stripe",
          metadata: {
            invoice_id: invoiceId,
            session_id: sessionId,
            payment_intent: paymentIntentId,
            amount: amountPaid,
            bar_package: aiBarPackage && aiBarPackage !== "none" ? aiBarPackage : undefined,
          },
        });
        if (addonEventError) console.error("Error logging addon payment event:", addonEventError);

        // Send internal notification email
        const { data: relatedBooking, error: relatedBookingError } = await supabase
          .from("bookings")
          .select("*")
          .eq("id", bookingId)
          .single();
        if (relatedBookingError) console.error("Error reading booking for addon receipt:", relatedBookingError);

        if (relatedBooking) {
          const inv = (paidInvoice ?? {}) as { total_amount?: number | string | null; processing_fee?: number | string | null; processing_fee_pct?: number | string | null };
          const receiptLines: AddonReceiptLine[] = addonReceiptLines(chargedLines, addonRevenueRows, Number(inv.total_amount ?? 0));
          const receiptRows = addonReceiptRows(
            receiptLines,
            addonFee(receiptLines, amountPaid, inv.processing_fee),
            inv.processing_fee_pct,
            amountPaid,
          );

          await sendInternalPaymentEmail(
            { ...relatedBooking, addon_invoice_id: invoiceId },
            "addon",
            amountPaid,
            currency,
            sessionId,
            paymentIntentId,
            { rows: receiptRows },
          );

          // The confirmation page promises a receipt. This event is claimed
          // once (stripe_event_log) and the reconcile path returns above, so
          // a Stripe retry never sends a second one. A failure is recorded for
          // the office; the payment itself stands.
          const receiptError = await sendAddonReceiptEmail(relatedBooking, receiptRows, amountPaid);
          const { error: receiptEventError } = await supabase.from("booking_events").insert({
            booking_id: bookingId,
            event_type: receiptError ? "addon_receipt_failed" : "addon_receipt_sent",
            channel: "email",
            metadata: { invoice_id: invoiceId, session_id: sessionId, to: relatedBooking.email ?? null, error: receiptError },
          });
          if (receiptEventError) console.error("Could not record add-on receipt event:", receiptEventError);
          if (receiptError) {
            try {
              await sendBillingAlert(`Add-on paid but receipt not sent: ${relatedBooking.reservation_number || bookingId}`, [
                ["Booking", `${relatedBooking.reservation_number || ""} (${bookingId})`],
                ["Customer", `${relatedBooking.full_name || ""} <${relatedBooking.email || ""}>`],
                ["Add-on invoice", String(invoiceId)],
                ["Amount", `$${amountPaid.toFixed(2)}`],
                ["Reason", receiptError],
                ["Action", "The payment is fine. Send the customer a receipt by hand."],
              ]);
            } catch (alertErr) {
              console.error("Could not send add-on receipt alert:", alertErr);
            }
          }
        } else {
          // No booking row = no customer email to send to. Never silent: the
          // office gets the alert and sends the receipt by hand. (Residual,
          // accepted: a worker that dies between the revenue insert and this
          // block also skips the receipt; the event trail shows no
          // addon_receipt_* row for that invoice.)
          const { error: receiptEventError } = await supabase.from("booking_events").insert({
            booking_id: bookingId,
            event_type: "addon_receipt_failed",
            channel: "email",
            metadata: { invoice_id: invoiceId, session_id: sessionId, error: "could not read booking for receipt" },
          });
          if (receiptEventError) console.error("Could not record add-on receipt event:", receiptEventError);
          try {
            await sendBillingAlert(`Add-on paid but receipt not sent: ${bookingId}`, [
              ["Booking", String(bookingId)],
              ["Add-on invoice", String(invoiceId)],
              ["Amount", `$${amountPaid.toFixed(2)}`],
              ["Reason", "Could not read the booking to send the receipt or the office email."],
              ["Action", "The payment is fine. Send the customer a receipt by hand."],
            ]);
          } catch (alertErr) {
            console.error("Could not send add-on receipt alert:", alertErr);
          }
        }

        await finishBookingEventClaim();

        console.log(`[STRIPE_EVENT_LOGGED] addon_invoice ${event.id} for invoice ${invoiceId}`);

        return new Response(JSON.stringify({ received: true }), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        });
      }

      if (paymentType === "balance") {
        const { data: currentBooking, error: currentBookingError } = await supabase
          .from("bookings")
          .select("balance_amount, balance_total_charged, balance_paid_at, status, reservation_number, full_name, email")
          .eq("id", bookingId)
          .single();

        if (currentBookingError) {
          console.error("Error fetching booking before balance update:", currentBookingError);
          if (releaseBookingEventClaim) await releaseBookingEventClaim();
          return new Response("Database error", { status: 500 });
        }

        const balanceFeeInfo = deriveProcessingFee(amountPaid, currentBooking?.balance_amount);

        const { data, error } = await supabase
          .from("bookings")
          .update({
            payment_status: "fully_paid",
            balance_paid_at: new Date().toISOString(),
            balance_fee: balanceFeeInfo.fee,
            balance_total_charged: amountPaid,
            ...(balanceFeeInfo.pct != null ? { processing_fee_pct: balanceFeeInfo.pct } : {}),
          })
          .eq("id", bookingId)
          .is("balance_paid_at", null)
          .select()
          .maybeSingle();

        if (error) {
          console.error("Error updating booking for balance payment:", error);
          if (releaseBookingEventClaim) await releaseBookingEventClaim();
          return new Response("Database error", { status: 500 });
        }
        if (!data) {
          console.log("Balance payment already processed, skipping duplicate");
          // Each Stripe event is claimed once (stripe_event_log), so reaching this
          // point means a DIFFERENT paid checkout session for a balance that was
          // already paid: the guest paid twice. Never silent.
          await logBookingEvent(supabase, bookingId, "duplicate_balance_payment", {
            session_id: sessionId,
            payment_intent: paymentIntentId,
            amount_paid: amountPaid,
            first_paid_at: currentBooking?.balance_paid_at ?? null,
          }, "stripe");
          await sendBillingAlert(`Possible double balance payment on ${currentBooking?.reservation_number || bookingId}`, [
            ["Booking", `${currentBooking?.reservation_number || ""} (${bookingId})`],
            ["Customer", `${currentBooking?.full_name || ""} <${currentBooking?.email || ""}>`],
            ["Second payment", `$${amountPaid} (payment intent ${paymentIntentId || "unknown"}, session ${sessionId})`],
            ["Balance already paid at", String(currentBooking?.balance_paid_at ?? "unknown")],
            ["Action", "Check Stripe. If both charges succeeded, refund the second one."],
          ]);
          await finishBookingEventClaim();
          return new Response(JSON.stringify({ received: true, skipped: "duplicate" }), {
            headers: { "Content-Type": "application/json" },
            status: 200,
          });
        }

        console.log("Booking fully paid:", bookingId);

        // Reconciliation: Stripe's charged total must equal what create-balance-payment-link
        // stored as expected BEFORE this update overwrote it with the actual amount.
        const expectedBalanceTotal = currentBooking?.balance_total_charged;
        if (currentBooking?.status === "cancelled") {
          await logBookingEvent(supabase, bookingId, "payment_on_cancelled_booking", { kind: "balance", amount_paid: amountPaid, session_id: sessionId }, "stripe");
          await sendBillingAlert(`Balance paid on a CANCELLED booking ${currentBooking?.reservation_number || bookingId}`, [
            ["Booking", `${currentBooking?.reservation_number || ""} (${bookingId})`],
            ["Customer", `${currentBooking?.full_name || ""} <${currentBooking?.email || ""}>`],
            ["Amount", `$${amountPaid} (payment intent ${paymentIntentId || "unknown"})`],
            ["Action", "The event was cancelled. Contact the customer and refund in Stripe if appropriate."],
          ]);
        }
        if (expectedBalanceTotal != null && Math.abs(amountPaid - Number(expectedBalanceTotal)) > 0.01) {
          console.warn(
            `RECONCILE_MISMATCH balance: Stripe charged $${amountPaid} but expected $${expectedBalanceTotal} (booking ${bookingId})`
          );
          await logBookingEvent(supabase, bookingId, "payment_amount_mismatch", {
            kind: "balance", expected: Number(expectedBalanceTotal), paid: amountPaid, session_id: sessionId,
          }, "stripe");
          await sendBillingAlert(`Balance amount mismatch on ${currentBooking?.reservation_number || bookingId}`, [
            ["Booking", `${currentBooking?.reservation_number || ""} (${bookingId})`],
            ["Expected", `$${Number(expectedBalanceTotal).toFixed(2)}`],
            ["Stripe charged", `$${amountPaid.toFixed(2)}`],
            ["Action", "Booking was marked fully paid. Verify the charge in Stripe and correct if needed."],
          ]);
        }

        // Cancel any pending balance retry jobs
        const { data: cancelledJobs, error: cancelError } = await supabase
          .from("scheduled_jobs")
          .update({
            status: "cancelled",
            last_error: "payment_completed_before_job_run",
            updated_at: new Date().toISOString(),
          })
          .eq("booking_id", bookingId)
          .in("job_type", ["balance_retry_1", "balance_retry_2", "balance_retry_3", "balance_retry_4", "balance_retry_5", "create_balance_payment_link"])
          .eq("status", "pending")
          .select("id, job_type");

        if (cancelError) {
          console.error("Error cancelling pending balance jobs:", cancelError);
        } else if (cancelledJobs && cancelledJobs.length > 0) {
          console.log(`Cancelled ${cancelledJobs.length} pending balance retry jobs:`, cancelledJobs.map(j => j.job_type));
        }

        // Log the balance payment event
        const { error: balanceEventError } = await supabase.from("booking_events").insert({
          booking_id: bookingId,
          event_type: "balance_paid",
          channel: "stripe",
          metadata: {
            session_id: sessionId,
            payment_intent: paymentIntentId,
            amount: data.balance_amount,
            cancelled_jobs: cancelledJobs?.map(j => j.job_type) || [],
          },
        });
        if (balanceEventError) console.error("Error logging balance payment event:", balanceEventError);

        // Send internal email notification
        await sendInternalPaymentEmail(data, "balance", amountPaid, currency, sessionId, paymentIntentId);

        // Send customer balance confirmation email
        try {
          console.log("Sending customer balance confirmation email for booking:", bookingId);
          const emailResponse = await fetch(`${supabaseUrl}/functions/v1/send-balance-confirmation`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${supabaseServiceKey}`,
            },
            body: JSON.stringify({
              booking_id: bookingId,
              email: data.email,
              full_name: data.full_name,
              reservation_number: data.reservation_number,
              event_date: data.event_date,
              event_type: data.event_type,
              number_of_guests: data.number_of_guests,
              booking_type: data.booking_type,
              start_time: data.start_time,
              end_time: data.end_time,
              total_amount: data.total_amount,
              deposit_amount: data.deposit_amount,
              balance_amount: data.balance_amount,
              amount_paid: amountPaid,
              // Persisted fee fields so the balance PDF shows exactly what Stripe charged
              processing_fee_pct: data.processing_fee_pct,
              balance_fee: data.balance_fee,
              balance_total_charged: data.balance_total_charged,
              base_rental: data.base_rental,
              cleaning_fee: data.cleaning_fee,
              package: data.package,
              package_cost: data.package_cost,
              package_start_time: data.package_start_time,
              package_end_time: data.package_end_time,
              setup_breakdown: data.setup_breakdown,
              tablecloths: data.tablecloths,
              tablecloth_quantity: data.tablecloth_quantity,
              optional_services: data.optional_services,
              taxes_fees: data.taxes_fees,
              bar_package: data.bar_package,
              bar_package_label: data.bar_package_label,
              bar_guest_count: data.bar_guest_count,
              bar_subtotal: data.bar_subtotal,
              bar_rate_per_guest: data.bar_rate_per_guest,
              alcohol_served: data.alcohol_served,
              bartender_start_time: data.bartender_start_time,
              bartender_end_time: data.bartender_end_time,
              bartender_cost: data.bartender_cost,
              bar_setup: data.bar_setup,
              bar_setup_cost: data.bar_setup_cost,
            }),
          });

          if (!emailResponse.ok) {
            console.error("Failed to send balance confirmation email:", bookingId, emailResponse.status);
          } else {
            console.log("Customer balance confirmation email sent successfully");
          }
        } catch {
          console.error("Error sending balance confirmation email:", bookingId);
        }

        await syncToGHL(bookingId);
        // Calendar sync handled automatically by DB trigger (bookings_sync_ghl_update)

        // Populate revenue items for this booking
        // R2-12 (86e40ach2): the payment is already recorded on the booking and
        // a Stripe retry would be answered as a duplicate, so a failed revenue
        // write must leave a trail the office sees (booking_events), as S-5
        // does for add-ons. Recording the failure never fails the webhook.
        let revenueFailure: string | null = null;
        try {
          console.log("[REVENUE] Populating revenue items for booking:", bookingId);
          const { error: revenueError } = await supabase.rpc('populate_booking_revenue_items', {
            p_booking_id: bookingId,
            p_is_historical: false
          });

          if (revenueError) {
            console.error('[REVENUE] Failed to populate revenue items:', revenueError);
            revenueFailure = revenueError.message ?? String(revenueError);
          } else {
            console.log('[REVENUE] Revenue items populated successfully');
          }
        } catch (revErr) {
          console.error('[REVENUE] Exception populating revenue items:', revErr);
          revenueFailure = revErr instanceof Error ? revErr.message : String(revErr);
        }
        if (revenueFailure) {
          try {
            const { error: revenueEventError } = await supabase.from("booking_events").insert({
              booking_id: bookingId,
              event_type: "revenue_write_failed",
              channel: "stripe",
              metadata: {
                payment_type: "balance",
                stripe_event_id: event.id,
                session_id: sessionId,
                error: revenueFailure,
              },
            });
            if (revenueEventError) {
              console.error("Could not record revenue_write_failed event:", revenueEventError);
            }
          } catch (evErr) {
            console.error("Could not record revenue_write_failed event:", evErr);
          }
        }

        console.log(`[STRIPE_EVENT_LOGGED] ${event.id} for booking ${bookingId}`);

      } else {
        // Handle deposit payment
        const { data: currentBooking, error: currentBookingError } = await supabase
          .from("bookings")
          .select("deposit_amount, deposit_total_charged, status, reservation_number, full_name, email")
          .eq("id", bookingId)
          .single();

        if (currentBookingError) {
          console.error("Error fetching booking before deposit update:", currentBookingError);
          if (releaseBookingEventClaim) await releaseBookingEventClaim();
          return new Response("Database error", { status: 500 });
        }

        const depositFeeInfo = deriveProcessingFee(amountPaid, currentBooking?.deposit_amount);

        const { data, error } = await supabase
          .from("bookings")
          .update({
            payment_status: "deposit_paid",
            deposit_paid_at: new Date().toISOString(),
            stripe_session_id: sessionId,
            stripe_payment_intent_id: paymentIntentId,
            deposit_fee: depositFeeInfo.fee,
            deposit_total_charged: amountPaid,
            ...(depositFeeInfo.pct != null ? { processing_fee_pct: depositFeeInfo.pct } : {}),
          })
          .eq("id", bookingId)
          .is("deposit_paid_at", null)
          .select()
          .maybeSingle();

        if (error) {
          console.error("Error updating booking:", error);
          if (releaseBookingEventClaim) await releaseBookingEventClaim();
          return new Response("Database error", { status: 500 });
        }
        if (!data) {
          console.log("Deposit payment already processed, skipping duplicate");
          // Events are claimed once (stripe_event_log), so this is a DIFFERENT
          // paid session for a deposit that was already recorded: paid twice.
          await logBookingEvent(supabase, bookingId, "duplicate_deposit_payment", {
            session_id: sessionId,
            payment_intent: paymentIntentId,
            amount_paid: amountPaid,
          }, "stripe");
          await sendBillingAlert(`Possible double deposit payment on ${currentBooking?.reservation_number || bookingId}`, [
            ["Booking", `${currentBooking?.reservation_number || ""} (${bookingId})`],
            ["Customer", `${currentBooking?.full_name || ""} <${currentBooking?.email || ""}>`],
            ["Second payment", `$${amountPaid} (payment intent ${paymentIntentId || "unknown"}, session ${sessionId})`],
            ["Action", "Check Stripe. If both charges succeeded, refund the second one."],
          ]);
          await finishBookingEventClaim();
          return new Response(JSON.stringify({ received: true, skipped: "duplicate" }), {
            headers: { "Content-Type": "application/json" },
            status: 200,
          });
        }

        console.log("Booking updated successfully:", bookingId);

        // Meta Purchase, server half — the authoritative one. This branch is
        // reached only by the call that actually flipped the booking to
        // deposit_paid (the deposit_paid_at guard above returns early on a
        // retry), and meta_event_delivery.meta_event_id is UNIQUE besides, so
        // a webhook redelivery can never produce a second Purchase.
        //
        // The balance payment and add-on invoices deliberately do NOT send
        // one: one booking is one conversion, or every channel would look
        // twice as efficient as it is.
        if (sessionAdConsent === false) {
          // This value was snapshotted into Stripe before redirect, so it is
          // authoritative even when the parallel booking update did not land.
          console.warn(
            `[stripe-webhook] Meta Purchase skipped for booking ${bookingId}: ad consent rejected`,
          );
        } else if (explicitPaymentType === "deposit" && bookingWithPolicy?.booking_origin === "website") {
          try {
            // QA sessions carry a Meta test code on the Stripe session; it is
            // honored only if it matches META_TEST_EVENT_CODE (meta-capi.ts).
            await sendPurchase(bookingId, session.metadata?.meta_test_event_code ?? null);
          } catch {
            // Ad delivery must never propagate into the payment path.
            console.error("[stripe-webhook] Meta Purchase failed:", bookingId);
          }
        } else {
          // Manual/admin-paid rows never enter this webhook. External bookings
          // and missing/unknown payment_type are intentionally not conversions.
          console.warn(`[stripe-webhook] Meta Purchase skipped for booking ${bookingId}: payment type/origin not eligible`);
        }

        // Reconciliation: Stripe's charged total must equal what create-checkout stored as
        // expected BEFORE this update overwrote it with the actual amount.
        const expectedDepositTotal = currentBooking?.deposit_total_charged;
        if (currentBooking?.status === "cancelled") {
          await logBookingEvent(supabase, bookingId, "payment_on_cancelled_booking", { kind: "deposit", amount_paid: amountPaid, session_id: sessionId }, "stripe");
          await sendBillingAlert(`Deposit paid on a CANCELLED booking ${currentBooking?.reservation_number || bookingId}`, [
            ["Booking", `${currentBooking?.reservation_number || ""} (${bookingId})`],
            ["Customer", `${currentBooking?.full_name || ""} <${currentBooking?.email || ""}>`],
            ["Amount", `$${amountPaid} (payment intent ${paymentIntentId || "unknown"})`],
            ["Action", "Review the booking; refund in Stripe if the event is not going ahead."],
          ]);
        }
        if (expectedDepositTotal != null && Math.abs(amountPaid - Number(expectedDepositTotal)) > 0.01) {
          console.warn(
            `RECONCILE_MISMATCH deposit: Stripe charged $${amountPaid} but expected $${expectedDepositTotal} (booking ${bookingId})`
          );
          await logBookingEvent(supabase, bookingId, "payment_amount_mismatch", {
            kind: "deposit", expected: Number(expectedDepositTotal), paid: amountPaid, session_id: sessionId,
          }, "stripe");
          await sendBillingAlert(`Deposit amount mismatch on ${currentBooking?.reservation_number || bookingId}`, [
            ["Booking", `${currentBooking?.reservation_number || ""} (${bookingId})`],
            ["Expected", `$${Number(expectedDepositTotal).toFixed(2)}`],
            ["Stripe charged", `$${amountPaid.toFixed(2)}`],
            ["Action", "Booking was marked deposit paid. Verify the charge in Stripe and correct if needed."],
          ]);
        }

        // Send internal email notification
        await sendInternalPaymentEmail(data, "deposit", amountPaid, currency, sessionId, paymentIntentId);

        // Send customer confirmation email (check policy first)
        const shouldSendConfirmation = policy?.send_customer_confirmation !== false;
        
        if (shouldSendConfirmation) {
          try {
            const emailResponse = await fetch(`${supabaseUrl}/functions/v1/send-booking-confirmation`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${supabaseServiceKey}`,
              },
              body: JSON.stringify({
              booking_id: bookingId,
              email: data.email,
              full_name: data.full_name,
              reservation_number: data.reservation_number,
              event_date: data.event_date,
              event_type: data.event_type,
              number_of_guests: data.number_of_guests,
              booking_type: data.booking_type,
              start_time: data.start_time,
              end_time: data.end_time,
              base_rental: data.base_rental,
              cleaning_fee: data.cleaning_fee,
              package: data.package,
              package_cost: data.package_cost,
              package_start_time: data.package_start_time,
              package_end_time: data.package_end_time,
              setup_breakdown: data.setup_breakdown,
              tablecloths: data.tablecloths,
              tablecloth_quantity: data.tablecloth_quantity,
              optional_services: data.optional_services,
              taxes_fees: data.taxes_fees,
              total_amount: data.total_amount,
              deposit_amount: data.deposit_amount,
              balance_amount: data.balance_amount,
              // Persisted fee fields so the deposit PDF shows exactly what Stripe charged
              processing_fee_pct: data.processing_fee_pct,
              deposit_fee: data.deposit_fee,
              deposit_total_charged: data.deposit_total_charged,
              bar_package: data.bar_package,
              bar_package_label: data.bar_package_label,
              bar_guest_count: data.bar_guest_count,
              bar_subtotal: data.bar_subtotal,
              bar_rate_per_guest: data.bar_rate_per_guest,
              alcohol_served: data.alcohol_served,
              bartender_start_time: data.bartender_start_time,
              bartender_end_time: data.bartender_end_time,
              bartender_cost: data.bartender_cost,
              bar_setup: data.bar_setup,
              bar_setup_cost: data.bar_setup_cost,
            }),
          });

            if (!emailResponse.ok) {
              console.error("Failed to send confirmation email:", bookingId, emailResponse.status);
            } else {
              console.log("Customer confirmation email sent successfully");
            }
          } catch {
            console.error("Error sending confirmation email:", bookingId);
          }
        } else {
          console.log(
            `[POLICY_SKIP] Customer confirmation email skipped ` +
            `(booking: ${bookingId}, policy: ${policy?.policy_name})`
          );
        }

        await syncToGHL(bookingId);
        // Calendar sync handled automatically by DB trigger (bookings_sync_ghl_insert/update)

        // Schedule balance payment jobs
        try {
          console.log("Triggering balance payment scheduling for booking:", bookingId);
          const scheduleResponse = await fetch(
            `${supabaseUrl}/functions/v1/schedule-balance-payment`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${supabaseServiceKey}`,
              },
              body: JSON.stringify({ booking_id: bookingId }),
            }
          );
          if (!scheduleResponse.ok) {
            console.error("Balance scheduling failed:", await scheduleResponse.text());
          } else {
            console.log("Balance scheduling succeeded for booking:", bookingId);
          }
        } catch (scheduleError) {
          console.error("Error scheduling balance payment:", scheduleError);
        }

        // Populate revenue items for this booking
        // R2-12 (86e40ach2): the payment is already recorded on the booking and
        // a Stripe retry would be answered as a duplicate, so a failed revenue
        // write must leave a trail the office sees (booking_events), as S-5
        // does for add-ons. Recording the failure never fails the webhook.
        let revenueFailure: string | null = null;
        try {
          console.log("[REVENUE] Populating revenue items for booking:", bookingId);
          const { error: revenueError } = await supabase.rpc('populate_booking_revenue_items', {
            p_booking_id: bookingId,
            p_is_historical: false
          });

          if (revenueError) {
            console.error('[REVENUE] Failed to populate revenue items:', revenueError);
            revenueFailure = revenueError.message ?? String(revenueError);
          } else {
            console.log('[REVENUE] Revenue items populated successfully');
          }
        } catch (revErr) {
          console.error('[REVENUE] Exception populating revenue items:', revErr);
          revenueFailure = revErr instanceof Error ? revErr.message : String(revErr);
        }
        if (revenueFailure) {
          try {
            const { error: revenueEventError } = await supabase.from("booking_events").insert({
              booking_id: bookingId,
              event_type: "revenue_write_failed",
              channel: "stripe",
              metadata: {
                payment_type: "deposit",
                stripe_event_id: event.id,
                session_id: sessionId,
                error: revenueFailure,
              },
            });
            if (revenueEventError) {
              console.error("Could not record revenue_write_failed event:", revenueEventError);
            }
          } catch (evErr) {
            console.error("Could not record revenue_write_failed event:", evErr);
          }
        }

        console.log(`[STRIPE_EVENT_LOGGED] ${event.id} for booking ${bookingId}`);
      }
      await finishBookingEventClaim();
    }

    if (event.type === "checkout.session.expired") {
      const session = event.data.object;
      const paymentType = session.metadata?.payment_type;

      if (paymentType === "standalone_invoice") {
        const invoiceId = session.metadata?.invoice_id;
        if (invoiceId) {
          const supabase = createClient(supabaseUrl, supabaseServiceKey);
          const { error: expireError } = await supabase
            .from("invoices")
            .update({ payment_status: "expired" })
            .eq("id", invoiceId)
            // Invoices sent with the permanent page (/pay/INV-xxxx) are still
            // payable when a 24h session dies: the page opens a new one. Only
            // invoices whose emailed link WAS the session become "expired".
            .not("payment_url", "like", "%/pay/INV-%")
            .eq("payment_status", "pending")
            // Only the session the invoice is on now: a resend closes the old
            // session first, and its late expiry event must not hide the new link.
            .eq("stripe_session_id", session.id)
            .is("paid_at", null);

          if (expireError) {
            console.error("Error expiring standalone invoice:", expireError);
          } else {
            console.log("Standalone invoice expired:", invoiceId);
          }
        }
      }

      // Add-on links die with their Checkout Session (24h). Mark the row so the
      // admin stops showing a dead link as "pending" (M-30, 86e40ach2). Only the
      // row that still points at THIS session, and only while unpaid.
      if (paymentType === "addon_invoice") {
        const invoiceId = session.metadata?.invoice_id;
        if (invoiceId) {
          const supabase = createClient(supabaseUrl, supabaseServiceKey);
          const { error: expireError } = await supabase
            .from("booking_addon_invoices")
            .update({ payment_status: "expired" })
            .eq("id", invoiceId)
            .eq("stripe_session_id", session.id)
            .eq("payment_status", "pending")
            .is("paid_at", null);

          if (expireError) {
            console.error("Error expiring addon invoice:", expireError);
          } else {
            console.log("Addon invoice expired:", invoiceId);
          }
        }
      }
    }

    return new Response(JSON.stringify({ received: true }), {
      headers: { "Content-Type": "application/json" },
      status: 200,
    });
  } catch (err: unknown) {
    if (releaseBookingEventClaim) {
      // The paid-at conditional transition prevents a retry from replaying
      // side effects if payment state was already committed before failure.
      await releaseBookingEventClaim();
    }
    console.error("Webhook processing failed");
    const errorMessage = err instanceof Error ? err.message : "Unknown error";
    return new Response(`Webhook Error: ${errorMessage}`, { status: releaseBookingEventClaim ? 500 : 400 });
  }
}));
