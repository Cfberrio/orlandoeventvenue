/**
 * Failed-SMS alert (ClickUp 1dfqjx6x6zd, Luis 12/04: "Keshie's 4 reminder
 * texts failed and nobody knew. Add an alert to the office when an SMS fails").
 *
 * GHL keeps every outbound SMS on the conversation with status "failed" or
 * "undelivered" and an `error` string like
 * "Error 21408 - Your account is not allowed to send SMS to this country or region."
 * Nothing in GHL notifies anyone. alert-sms-failures polls the conversations
 * API every 15 minutes, keeps the failures it has not alerted yet, and emails
 * the office one summary. This module is the pure part: what counts as a
 * failure, what each error means, and the email.
 *
 * Real failures Jul-Dec 2026 (40-day pull, 12/04): 21408 international x14
 * (Keshie, +1 242), 30006 landline x3 (missed-call text), 30007 carrier
 * block x1 (Sapphire Bell, 11/23).
 */

import { escapeHtml } from "./email-layout.ts";

export const SMS_FAILED_STATUSES = new Set(["failed", "undelivered"]);

/** How far back each run looks. Runs every 15 min; 3 h covers missed runs. */
export const SMS_FAILURE_LOOKBACK_MS = 3 * 60 * 60 * 1000;

export interface GhlMessage {
  id?: string;
  conversationId?: string;
  contactId?: string;
  messageType?: string;
  direction?: string;
  status?: string;
  error?: string;
  source?: string;
  to?: string;
  body?: string;
  dateAdded?: string | number;
}

export interface SmsFailure {
  messageId: string;
  conversationId: string;
  contactId: string | null;
  contactName: string | null;
  to: string | null;
  status: string;
  errorCode: string | null;
  errorText: string;
  source: string | null;
  bodyPreview: string;
  sentAt: string;
}

export interface BookingMatch {
  id: string;
  reservation_number: string | null;
  full_name: string | null;
  event_date: string | null;
}

export function messageTimeMs(value: string | number | undefined | null): number | null {
  if (value === undefined || value === null || value === "") return null;
  const ms = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** An outbound SMS that GHL marked failed/undelivered at or after `sinceMs`. */
export function isRecentFailedSms(m: GhlMessage, sinceMs: number): boolean {
  if (m.messageType !== "TYPE_SMS" || m.direction !== "outbound") return false;
  if (!SMS_FAILED_STATUSES.has(String(m.status ?? "").toLowerCase())) return false;
  if (!m.id || !m.conversationId) return false;
  const t = messageTimeMs(m.dateAdded);
  return t !== null && t >= sinceMs;
}

export function extractErrorCode(error: string | null | undefined): string | null {
  const m = /\b(\d{5})\b/.exec(error ?? "");
  return m ? m[1] : null;
}

/** Plain-English meaning and what the office should do, per carrier code. */
export function explainSmsError(code: string | null): { meaning: string; action: string } {
  switch (code) {
    case "21408":
      return {
        meaning: "International number: SMS to this country is not enabled on our line.",
        action: "The guest gets no texts at all (door code, reminders). Call or email them now.",
      };
    case "30006":
    case "21614":
      return {
        meaning: "Landline or non-mobile number. It cannot receive texts.",
        action: "Call them back instead.",
      };
    case "30007":
      return {
        meaning: "The carrier blocked the message content (spam filter).",
        action: "Call them, or resend a shorter text without links.",
      };
    case "30003":
      return {
        meaning: "The phone is off or out of reach.",
        action: "Resend later or call.",
      };
    case "30005":
    case "21211":
      return {
        meaning: "The number does not exist or is invalid.",
        action: "Confirm the right number with the guest by email.",
      };
    case "30004":
      return {
        meaning: "The recipient blocks messages from our number.",
        action: "Call or email them.",
      };
    case "21610":
      return {
        meaning: "The guest replied STOP (opted out of texts).",
        action: "Do not text. Call or email them.",
      };
    default:
      return {
        meaning: "The carrier did not deliver the message.",
        action: "Open the conversation in GHL and call the guest if the text mattered.",
      };
  }
}

export function toFailure(m: GhlMessage, contactName: string | null): SmsFailure {
  const errorText = String(m.error ?? "").trim() || "No error text from GHL";
  const t = messageTimeMs(m.dateAdded);
  return {
    messageId: String(m.id),
    conversationId: String(m.conversationId),
    contactId: m.contactId ? String(m.contactId) : null,
    contactName: contactName?.trim() || null,
    to: m.to ? String(m.to) : null,
    status: String(m.status ?? "").toLowerCase(),
    errorCode: extractErrorCode(errorText),
    errorText,
    source: m.source ? String(m.source) : null,
    bodyPreview: String(m.body ?? "").replace(/\s+/g, " ").trim().slice(0, 160),
    sentAt: t !== null ? new Date(t).toISOString() : new Date(0).toISOString(),
  };
}

/** Last 10 digits, so +1 (407) 974-5979 and 4079745979 compare equal. */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : null;
}

/**
 * True when `next` is the better booking to show for a phone number than
 * `prev`: the nearest upcoming event wins; with only past events, the most
 * recent one. Order-independent.
 */
export function preferBooking(
  prev: { event_date: string | null } | undefined,
  next: { event_date: string | null },
  today: string,
): boolean {
  if (!prev) return true;
  const p = prev.event_date ?? "";
  const n = next.event_date ?? "";
  const pUpcoming = p >= today;
  const nUpcoming = n >= today;
  if (pUpcoming !== nUpcoming) return nUpcoming;
  return pUpcoming ? n < p : n > p;
}

export function ghlConversationUrl(locationId: string, conversationId: string): string {
  return `https://app.gohighlevel.com/v2/location/${encodeURIComponent(locationId)}/conversations/conversations/${encodeURIComponent(conversationId)}`;
}

function orlandoTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function sourceLabel(source: string | null): string {
  if (source === "workflow") return "Automated (GHL workflow)";
  if (source === "app") return "Sent from GHL inbox / missed-call text";
  return source ? escapeHtml(source) : "unknown";
}

export function buildSmsFailureEmail(
  failures: Array<{ failure: SmsFailure; booking: BookingMatch | null }>,
  locationId: string,
): { subject: string; text: string; html: string } {
  const first = failures[0]?.failure;
  const who = first?.contactName || first?.to || "a guest";
  const subject = failures.length === 1
    ? `SMS not delivered: ${who}`
    : `${failures.length} SMS not delivered (${who} and others)`;

  const textLines: string[] = [];
  const blocks = failures.map(({ failure: f, booking }) => {
    const { meaning, action } = explainSmsError(f.errorCode);
    const url = ghlConversationUrl(locationId, f.conversationId);
    const bookingLine = booking
      ? `${booking.reservation_number ?? "booking"}${booking.event_date ? `, event ${booking.event_date}` : ""}`
      : "No booking matched this number";
    textLines.push(
      `${f.contactName ?? "Unknown contact"} (${f.to ?? "no number"}) - ${orlandoTime(f.sentAt)}`,
      `  ${meaning} ${action}`,
      `  Booking: ${bookingLine}`,
      `  Message: ${f.bodyPreview}`,
      `  GHL error: ${f.errorText}`,
      `  Conversation: ${url}`,
      "",
    );
    const row = (label: string, value: string) =>
      `<tr><td style="padding:4px 12px 4px 0;color:#64748b;font-size:13px;vertical-align:top;white-space:nowrap;">${label}</td><td style="padding:4px 0;color:#0f172a;font-size:13px;">${value}</td></tr>`;
    return `
<div style="border:1px solid #fecaca;border-left:4px solid #dc2626;border-radius:8px;padding:16px;margin:0 0 16px 0;">
<p style="margin:0 0 4px 0;font-size:16px;font-weight:700;color:#0f172a;">${escapeHtml(f.contactName ?? "Unknown contact")} <span style="font-weight:400;color:#64748b;">${escapeHtml(f.to ?? "")}</span></p>
<p style="margin:0 0 4px 0;font-size:14px;color:#991b1b;font-weight:600;">${escapeHtml(meaning)}</p>
<p style="margin:0 0 12px 0;font-size:14px;color:#0f172a;"><strong>What to do:</strong> ${escapeHtml(action)}</p>
<table cellpadding="0" cellspacing="0" style="margin:0 0 12px 0;">
${row("Sent", escapeHtml(orlandoTime(f.sentAt)))}
${row("Booking", escapeHtml(bookingLine))}
${row("Type", sourceLabel(f.source))}
${row("Message", escapeHtml(f.bodyPreview || "(empty)"))}
${row("GHL error", escapeHtml(f.errorText))}
</table>
<a href="${escapeHtml(url)}" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;padding:8px 14px;border-radius:6px;font-size:13px;font-weight:600;">Open conversation in GHL</a>
</div>`;
  });

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;">
<div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px;">
<h1 style="margin:0 0 8px 0;font-size:20px;color:#dc2626;">Text message not delivered</h1>
<p style="margin:0 0 20px 0;font-size:14px;color:#475569;">GHL could not deliver ${failures.length === 1 ? "this text" : `these ${failures.length} texts`}. The guest did not get ${failures.length === 1 ? "it" : "them"}.</p>
${blocks.join("\n")}
<p style="margin:16px 0 0 0;font-size:11px;color:#94a3b8;">Automated alert from the OEV booking system (alert-sms-failures). Each failed text is reported once.</p>
</div></body></html>`;

  return { subject, text: textLines.join("\n"), html };
}

export function buildMonitorBrokenEmail(reason: string): { subject: string; text: string; html: string } {
  const subject = "SMS failure alerts are not working";
  const text =
    `The check that warns you when a text to a guest fails could not read GHL today.\n\n` +
    `Reason: ${reason}\n\nUntil this is fixed, failed texts will not be reported. Forward this to Cristian.`;
  const html = `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;padding:24px;">
<h1 style="font-size:18px;color:#dc2626;margin:0 0 12px 0;">${escapeHtml(subject)}</h1>
<p style="font-size:14px;color:#0f172a;">The check that warns you when a text to a guest fails could not read GHL today.</p>
<p style="font-size:14px;color:#0f172a;"><strong>Reason:</strong> ${escapeHtml(reason)}</p>
<p style="font-size:14px;color:#0f172a;">Until this is fixed, failed texts will not be reported. Forward this to Cristian.</p>
</body></html>`;
  return { subject, text, html };
}
