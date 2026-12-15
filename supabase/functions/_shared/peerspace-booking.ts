// Peerspace booking messages (ClickUp 1dfqjx6zcmv, Luis 2026-12-14).
//
// Peerspace cannot send anything by itself when a booking is confirmed: its
// templates are sent by hand and its scheduled messages are set per thread and
// only relative to the event time. Every Peerspace email does carry a Reply-To
// address (prod-…@reply.peerspace.com) that posts the reply in the guest's
// Peerspace thread, so peerspace-booking-messages answers those emails.
//
// Pure helpers only (no Deno, no supabase-js) so the vitest edge suite loads
// this file. The guest copy below is Luis's approved text, word for word: do
// not reword it, and never add links, codes, payment talk or alcohol rules.
// Vault copy: Templates/Peerspace-Booking-Sequence.md.

export const PEERSPACE_SENDER = "team@peerspace.com";
const RELAY_RE = /^[a-z0-9._-]+@reply\.peerspace\.com$/i;
const VENUE_TZ = "America/New_York";
export const NO_REPLY_AFTER_MS = 24 * 60 * 60 * 1000;

export interface MailHeader {
  name?: string;
  value?: string;
}

export interface PeerspaceBooking {
  guestName: string; // "Franck J."
  firstName: string; // "Franck"
  activity: string; // "Baby Shower"
  eventDate: string; // "2027-03-22"
  startTime: string; // "17:00"
  endTime: string; // "22:30"
  guests: number | null;
  payout: number | null;
  replyTo: string;
}

// ---------------------------------------------------------------------------
// Reading Peerspace emails
// ---------------------------------------------------------------------------

export type PeerspaceEmailKind = "booked" | "message" | "cancelled" | "unknown_booking" | "other";

/** What a Peerspace email is about, from its subject. */
export function classifySubject(subject: string): PeerspaceEmailKind {
  const s = subject.trim();
  if (/ booked your space on /i.test(s)) return "booked";
  if (/ sent you a new message$/i.test(s)) return "message";
  if (/\bcancel+(ed|ation|s)?\b/i.test(s)) return "cancelled";
  if (/\b(declined|expired|was sent to)\b/i.test(s)) return "other";
  // Not seen yet on this account (e.g. an accepted invite to book). A person
  // looks at it; the guest gets nothing automatic from a format we don't know.
  if (/\b(accepted|approved|confirmed|rescheduled|booking request)\b/i.test(s)) return "unknown_booking";
  return "other";
}

function header(headers: MailHeader[], name: string): string {
  return headers.find((h) => (h.name ?? "").toLowerCase() === name)?.value ?? "";
}

/**
 * Gmail's own verdict that Peerspace sent it. Only the first
 * Authentication-Results header counts: Gmail adds its own on top, and a
 * forged one further down is ignored.
 */
export function isAuthenticPeerspace(sender: string, headers: MailHeader[]): boolean {
  const address = (/<([^>]+)>/.exec(sender)?.[1] ?? sender).trim().toLowerCase();
  if (address !== PEERSPACE_SENDER) return false;
  const verdict = header(headers, "authentication-results");
  return /^\s*mx\.google\.com;/i.test(verdict) &&
    /\bdmarc=pass\b/i.test(verdict) &&
    /header\.from=peerspace\.com\b/i.test(verdict);
}

/** The address that posts in the guest's thread, or null if it is anything else. */
export function relayAddress(headers: MailHeader[]): string | null {
  const raw = header(headers, "reply-to");
  const address = (/<([^>]+)>/.exec(raw)?.[1] ?? raw).trim();
  return RELAY_RE.test(address) ? address : null;
}

function lines(body: string): string[] {
  return body
    .replace(/<https?:[^>]*>/g, " ")
    .replace(/[ -‏⁠﻿͏]/g, "")
    .replace(/&apos;|&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "Mon, Mar 22, 2027" -> "2027-03-22" */
export function parseDate(text: string): string | null {
  const m = /\b([A-Z][a-z]{2})[a-z]* (\d{1,2}), (\d{4})\b/.exec(text);
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  if (!m || month < 0) return null;
  return `${m[3]}-${String(month + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

function to24h(t: string): string | null {
  const m = /^(\d{1,2}):(\d{2}) ?(AM|PM)$/i.exec(t.trim());
  if (!m) return null;
  const h = (Number(m[1]) % 12) + (m[3].toUpperCase() === "PM" ? 12 : 0);
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

/** "5:00 PM - 10:30 PM EDT" -> ["17:00", "22:30"]; null unless it ends the same day. */
export function parseTimeRange(text: string): [string, string] | null {
  const m = /^(\d{1,2}:\d{2} ?[AP]M) ?[-–] ?(\d{1,2}:\d{2} ?[AP]M)(?: [A-Z]{2,4})?$/i.exec(text.trim());
  const start = m && to24h(m[1]);
  const end = m && to24h(m[2]);
  return start && end && end > start ? [start, end] : null;
}

function money(text: string): number | null {
  const m = /\$([\d,]+(?:\.\d{2})?)/.exec(text);
  return m ? Number(m[1].replace(/,/g, "")) : null;
}

/**
 * Reads a "X booked your space on DATE" email. Every field the guest will see
 * must be present and consistent; otherwise the reason comes back and a person
 * handles the booking. A guest never gets a half-filled message.
 */
export function parseBookedEmail(
  subject: string,
  body: string,
  headers: MailHeader[],
): { ok: true; booking: PeerspaceBooking } | { ok: false; reason: string } {
  const fail = (reason: string) => ({ ok: false as const, reason });
  const subj = /^(.+?) booked your space on (.+)$/i.exec(subject.trim());
  if (!subj) return fail("the subject is not a Peerspace booking");
  const guestName = subj[1].trim();
  const firstName = guestName.split(/\s+/)[0];
  if (!/^\p{L}[\p{L}\p{M}'’-]*$/u.test(firstName)) return fail("could not read the guest's first name");

  const replyTo = relayAddress(headers);
  if (!replyTo) return fail("the email has no Peerspace reply address");

  const l = lines(body);
  const dt = l.findIndex((x) => /^date and time$/i.test(x));
  const eventDate = dt >= 0 ? parseDate(l[dt + 1] ?? "") : null;
  const range = dt >= 0 ? parseTimeRange(l[dt + 2] ?? "") : null;
  if (!eventDate || !range) return fail("could not read the event date and time");
  if (parseDate(subj[2]) !== eventDate) return fail("the date in the subject and in the booking details do not match");

  // "Message from Franck J.:" / "Baby Shower" / "\"Hi Luis, …\""
  const from = l.findIndex((x) => /^message from .+:$/i.test(x));
  const activity = from >= 0 ? (l[from + 1] ?? "") : "";
  if (!activity || activity.length > 40 || /^["“]|^(send message|reply to this email)/i.test(activity) || /[{}<>@]|https?:/i.test(activity)) {
    return fail("could not read the activity");
  }

  const at = l.findIndex((x) => /^attendees$/i.test(x));
  const guests = at >= 0 && /^\d+$/.test(l[at + 1] ?? "") ? Number(l[at + 1]) : null;
  const pay = l.findIndex((x) => /^payout$/i.test(x));
  return {
    ok: true,
    booking: {
      guestName, firstName, activity, eventDate,
      startTime: range[0], endTime: range[1],
      guests, payout: pay >= 0 ? money(l[pay + 1] ?? "") : null, replyTo,
    },
  };
}

export interface GuestMessage {
  guestName: string;
  text: string;
  eventDate: string | null;
  startTime: string | null;
}

/** Reads a "X sent you a new message" email. */
export function parseGuestMessage(subject: string, body: string): GuestMessage | null {
  const guestName = /^(.+?) sent you a new message$/i.exec(subject.trim())?.[1]?.trim();
  if (!guestName) return null;
  const l = lines(body);
  const from = l.findIndex((x) => /^message from .+:$/i.test(x));
  if (from < 0) return null;
  let to = l.findIndex((x, i) => i > from && /^\*?stay safe on peerspace/i.test(x));
  if (to < 0) to = l.findIndex((x, i) => i > from && /^reply to this email/i.test(x));
  if (to < 0) return null;
  // The booking's date and time, e.g. "Mon, Mar 22, 2027, 5:00 PM - 10:30 PM".
  const dt = l.findIndex((x, i) => i > to && /^date and time$/i.test(x));
  const when = dt >= 0 ? (l[dt + 1] ?? "") : "";
  const range = parseTimeRange(when.replace(/^.*?\d{4},? ?/, ""));
  return {
    guestName,
    text: l.slice(from + 1, to).join("\n"),
    eventDate: parseDate(when),
    startTime: range?.[0] ?? null,
  };
}

/** "Franck J." and "Franck J" are the same guest; "Seth J CSC" starts with one. */
export function nameKey(name: string): string {
  return name.toLowerCase().replace(/[.’']/g, "").replace(/\s+/g, " ").trim().split(" ").slice(0, 2).join(" ");
}

/** The email and cell number a guest typed, if they are in the text. */
export function extractContact(text: string): { email: string | null; phone: string | null } {
  const emails = [...new Set(
    (text.match(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi) ?? []).map((e) => e.toLowerCase()),
  )].filter((e) => !/@(?:[a-z0-9-]+\.)*peerspace\.com$/.test(e));
  // We ask for "1. Best email / 2. Cell phone number", so drop those markers.
  const rest = text.replace(/\S+@\S+/g, " ").replace(/(?<!\S)[12][.)]\s*/g, " ");
  // A US number by its real shape (area code and exchange start 2-9), so a date
  // followed by an hour never passes; a foreign number only with its "+".
  const US = /(?<![\d+])(?:\+?1[ .-]?)?\(?[2-9]\d{2}\)?[ .-]*[2-9]\d{2}[ .-]*\d{4}(?!\d)/g;
  const FOREIGN = /\+(?!1)\d[\d().\- ]{6,18}\d/g;
  const raw = [...(rest.match(FOREIGN) ?? []), ...(rest.replace(FOREIGN, " ").match(US) ?? [])];
  const phones = [...new Map(raw.map((p) => [p.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, ""), p.trim()])).values()];
  // Two different emails or numbers: a person picks, we do not guess.
  return { email: emails.length === 1 ? emails[0] : null, phone: phones.length === 1 ? phones[0] : null };
}

// ---------------------------------------------------------------------------
// Guest copy (approved by Luis, 2026-12-14)
// ---------------------------------------------------------------------------

/** "2027-03-22" -> "Monday, March 22" */
export function dateText(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${iso}T12:00:00Z`));
}

/** "17:00" -> "5 PM"; "22:30" -> "10:30 PM" */
export function timeText(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h >= 12 ? "PM" : "AM"}`;
}

type CopyFields = Pick<PeerspaceBooking, "firstName" | "activity" | "eventDate" | "startTime" | "endTime">;
export type MessageCode = "ps01" | "ps02" | "ps03";

export function guestMessage(code: MessageCode, b: CopyFields): string {
  const date = dateText(b.eventDate);
  const start = timeText(b.startTime);
  if (code === "ps01") {
    return `Hi ${b.firstName}, welcome! Your ${b.activity} on ${date}, ${start}–${timeText(b.endTime)} is confirmed. We're glad to have you.

To get you set up, please reply with:
1. Best email
2. Cell phone number

We'll send your event details there: your reservation number, reminders, and your Event Page, where your door code shows up 1 hour before you start.

Questions anytime, just message here.

Luis, Orlando Event Venue`;
  }
  if (code === "ps02") {
    return `Hi ${b.firstName}, just checking in. Could you send your email and cell number? We need them to send your door access and reminders for ${date}. Thank you!`;
  }
  return `Got it, thank you! You'll get an email from us shortly with your reservation number. On event day, your door code appears on your Event Page 1 hour before ${start}. See you ${date}!`;
}

/** Base64 with short lines. Plain text gets re-wrapped at 72 characters on the
 * way and Peerspace shows those breaks to the guest (seen 2026-12-15). */
export function toBase64Body(text: string): string {
  const bytes = new TextEncoder().encode(text.replace(/\r?\n/g, "\r\n"));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return (btoa(bin).match(/.{1,76}/g) ?? []).join("\r\n");
}

// ---------------------------------------------------------------------------
// What to do next for one booking
// ---------------------------------------------------------------------------

export interface ThreadRow extends CopyFields {
  id: string;
  guestName: string;
  guests: number | null;
  payout: number | null;
  contactEmail: string | null;
  contactPhone: string | null;
  guestRepliedAt: string | null;
  cancelledAt: string | null;
  bookingId: string | null;
  ps01SentAt: string | null;
  ps01ClaimedAt: string | null;
  ps02SentAt: string | null;
  ps02ClaimedAt: string | null;
  ps03SentAt: string | null;
  ps03ClaimedAt: string | null;
  lastAlertAt: string | null;
}

/** UTC ms of a venue-local date and time, DST included. */
export function venueMs(date: string, hhmm: string): number {
  const guess = Date.parse(`${date}T${hhmm}:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: VENUE_TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date(guess));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return guess + (guess - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`));
}

/** The guest wrote back after the welcome (a question sent before it is not an answer to it). */
function answered(r: ThreadRow): boolean {
  return !!r.guestRepliedAt && !!r.ps01SentAt && Date.parse(r.guestRepliedAt) > Date.parse(r.ps01SentAt);
}

/** The guest message due now, if any. A claimed message is never sent again. */
export function dueMessage(r: ThreadRow, nowMs: number): MessageCode | null {
  if (r.cancelledAt || venueMs(r.eventDate, r.startTime) <= nowMs) return null;
  if (r.contactEmail && r.contactPhone) return r.ps03ClaimedAt ? null : "ps03";
  if (r.bookingId) return null; // already in OEV: we have the contact
  if (!r.ps01ClaimedAt) return "ps01";
  if (r.ps01SentAt && !r.ps02ClaimedAt && !answered(r) && nowMs - Date.parse(r.ps01SentAt) >= NO_REPLY_AFTER_MS) {
    return "ps02";
  }
  return null;
}

export type AlertReason = "enter_booking" | "send_failed" | "needs_reply" | "no_contact";

/** Why the office must act on this booking now, or null. */
export function officeReason(r: ThreadRow, nowMs: number): AlertReason | null {
  if (r.cancelledAt || venueMs(r.eventDate, r.endTime) <= nowMs) return null;
  if (r.bookingId) return null;
  if (r.contactEmail && r.contactPhone) return "enter_booking";
  const STUCK_MS = 15 * 60 * 1000;
  const stuck = (claimed: string | null, sent: string | null) => !!claimed && !sent && nowMs - Date.parse(claimed) > STUCK_MS;
  if (stuck(r.ps01ClaimedAt, r.ps01SentAt) || stuck(r.ps02ClaimedAt, r.ps02SentAt)) return "send_failed";
  if (answered(r)) return "needs_reply";
  if (r.ps02SentAt && nowMs - Date.parse(r.ps02SentAt) >= NO_REPLY_AFTER_MS) return "no_contact";
  // Booked less than a day ahead: the 24 h reminder would come too late.
  if (venueMs(r.eventDate, r.startTime) - nowMs < NO_REPLY_AFTER_MS) return "no_contact";
  return null;
}

/** First alert right away, then once a day until it is solved. */
export function alertDue(r: ThreadRow, reason: AlertReason | null, lastReason: string | null, nowMs: number): boolean {
  if (!reason) return false;
  return !r.lastAlertAt || lastReason !== reason || nowMs - Date.parse(r.lastAlertAt) >= 24 * 60 * 60 * 1000;
}

// ---------------------------------------------------------------------------
// Office email
// ---------------------------------------------------------------------------

const ADMIN_SCHEDULE_URL = "https://orlandoeventvenue.org/admin/schedule";
const PEERSPACE_INBOX_URL = "https://www.peerspace.com/inbox";

const HEADLINE: Record<AlertReason, (r: ThreadRow) => [string, string]> = {
  enter_booking: (r) => [
    `Enter ${r.guestName}'s Peerspace booking (${dateText(r.eventDate)})`,
    "We have the email and cell. Open Schedule, choose External Booking, and copy the details below. The confirmation email goes out by itself when you save.",
  ],
  send_failed: (r) => [
    `Check ${r.guestName}'s Peerspace thread`,
    "An automatic message may not have arrived. Open the thread. If the message is not there, send it from Message templates.",
  ],
  needs_reply: (r) => [
    `${r.guestName} wrote on Peerspace, contact still missing`,
    "They replied, but we could not read both an email and a cell number. Answer in the thread. If both are already there, enter the booking.",
  ],
  no_contact: (r) => [
    `No email or cell yet from ${r.guestName} (${dateText(r.eventDate)})`,
    "They have not sent their contact details. Message them on Peerspace, then enter the booking in OEV.",
  ],
};

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function render(subject: string, intro: string, rows: Array<[string, string]>, link: [string, string]) {
  const text = `${intro}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${link[0]}: ${link[1]}`;
  const html = `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;padding:24px;color:#0f172a;">
<h1 style="font-size:18px;margin:0 0 12px 0;">${esc(subject)}</h1>
<p style="font-size:14px;line-height:1.5;margin:0 0 16px 0;">${esc(intro)}</p>
<table cellpadding="6" style="font-size:14px;border-collapse:collapse;">
${rows.map(([k, v]) => `<tr><td style="color:#475569;">${esc(k)}</td><td><strong>${esc(v)}</strong></td></tr>`).join("\n")}
</table>
<p style="margin:20px 0 0 0;"><a href="${link[1]}" style="font-size:14px;">${esc(link[0])}</a></p>
</body></html>`;
  return { subject, text, html };
}

export function buildOfficeEmail(reason: AlertReason, r: ThreadRow): { subject: string; text: string; html: string } {
  const [subject, intro] = HEADLINE[reason](r);
  const [y, m, d] = r.eventDate.split("-");
  return render(subject, intro, [
    ["Booking type", "Hourly"],
    ["Event date", `${m}/${d}/${y}`],
    ["Time", `${timeText(r.startTime)} to ${timeText(r.endTime)}`],
    ["Event type", r.activity],
    ["Guests", r.guests === null ? "not listed" : String(r.guests)],
    ["Total amount paid (Peerspace payout)", r.payout === null ? "not listed" : `$${r.payout.toFixed(2)}`],
    ["Client name", r.guestName],
    ["Email", r.contactEmail ?? "missing"],
    ["Phone", r.contactPhone ?? "missing"],
  ], reason === "enter_booking" ? ["Open Schedule", ADMIN_SCHEDULE_URL] : ["Open the Peerspace inbox", PEERSPACE_INBOX_URL]);
}

/** An email the automation could not handle: a person looks at it. */
export function buildReviewEmail(subject: string, reason: string): { subject: string; text: string; html: string } {
  return render(
    "Check this Peerspace email",
    "The automatic Peerspace messages could not handle this email, so the guest did not get an automatic reply. Open Peerspace and take it from there.",
    [["Peerspace email", subject], ["Reason", reason]],
    ["Open the Peerspace inbox", PEERSPACE_INBOX_URL],
  );
}
