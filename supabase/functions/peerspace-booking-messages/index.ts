// peerspace-booking-messages: answers Peerspace bookings on the new OEV account.
// ClickUp 1dfqjx6zcmv (Luis, 12/14). Logic and copy: _shared/peerspace-booking.ts.
//
// Caller: pg_cron every 5 min (internal secret), service role, or an admin.
// Each run:
//   1. Reads the Peerspace emails composio-gmail-webhook already logged in
//      gmail_draft_log (plus one Gmail search an hour, in case a webhook was
//      missed) and claims each one once in public.peerspace_emails.
//      "X booked your space" creates a row in public.peerspace_bookings;
//      "X sent you a new message" saves the guest's email and cell.
//   2. Sends the guest the message that is due (welcome, 24 h reminder,
//      contact received) by answering the booking email, which Peerspace posts
//      in the guest's thread. Each message is claimed before sending and is
//      never sent twice: if a send is in doubt, the office is told instead.
//   3. Emails the office what needs a person: enter the booking as External,
//      a guest who has not answered, an email it could not read.
//
// To stop it: select cron.unschedule('peerspace-booking-messages');

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { withBuild } from "../_shared/build-info.ts";
import { authorizeInternalCaller, callerRefusal } from "../_shared/caller-auth.ts";
import { sanitizeForSmtp } from "../_shared/email-layout.ts";
import {
  alertDue,
  buildOfficeEmail,
  buildReviewEmail,
  classifySubject,
  dueMessage,
  extractContact,
  guestMessage,
  isAuthenticPeerspace,
  type MailHeader,
  type MessageCode,
  nameKey,
  officeReason,
  parseBookedEmail,
  parseGuestMessage,
  PEERSPACE_SENDER,
  type PeerspaceEmailKind,
  type ThreadRow,
  toBase64Body,
} from "../_shared/peerspace-booking.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-sync-secret",
};

const COMPOSIO_BASE = "https://backend.composio.dev/api/v3";
const LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_EMAILS_PER_RUN = 10;
// 5, 10, 20... minutes, up to 2 h apart: covers a Gmail outage of most of a day.
const MAX_EMAIL_ATTEMPTS = 12;
const retryDelayMs = (attempts: number) => Math.min(2 * 60, 5 * 2 ** (attempts - 1)) * 60 * 1000 - 60 * 1000;
const MAX_SEND_ATTEMPTS = 3;
const STALE_CLAIM_MS = 15 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;
const SMTP_TIMEOUT_MS = 20_000;

// deno-lint-ignore no-explicit-any
type Db = any;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Throws on a database error so a failed write is never taken for a success. */
function must<T>(res: { data: T; error: { message?: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message ?? "database error"}`);
  return res.data;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 400);
const nowIso = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// Gmail (read only) and SMTP
// ---------------------------------------------------------------------------

async function composioRead(tool: "GMAIL_FETCH_EMAILS" | "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", args: Record<string, unknown>) {
  const res = await fetch(`${COMPOSIO_BASE}/tools/execute/${tool}`, {
    method: "POST",
    headers: { "x-api-key": Deno.env.get("COMPOSIO_API_KEY") ?? "", "content-type": "application/json" },
    body: JSON.stringify({
      user_id: Deno.env.get("COMPOSIO_USER_ID"),
      connected_account_id: Deno.env.get("COMPOSIO_CONNECTED_ACCOUNT_ID"),
      arguments: { ...args, user_id: "me" },
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Gmail read failed (${res.status})`);
  const j = await res.json();
  if (j?.successful === false || j?.error) throw new Error("Gmail read failed");
  return j?.data ?? j;
}

class SmtpTimeout extends Error {}

/** Failures that can only happen before Gmail takes the message (no connection,
 * login refused). Any other error may hide a delivery, so it is not resent. */
const notDelivered = (e: unknown) =>
  !(e instanceof SmtpTimeout) &&
  /credentials not configured|connection refused|ECONNREFUSED|dns error|failed to lookup|\b(421|454|530|534|535)\b/i.test(errText(e));

type Mail =
  | { to: string; subject: string; plain: string }
  | { to: string; subject: string; text: string; html: string };

async function sendMail(mail: Mail): Promise<void> {
  const username = Deno.env.get("GMAIL_USER");
  const password = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!username || !password) throw new Error("Gmail credentials not configured");
  const client = new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username, password } },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const content = "plain" in mail
      ? { mimeContent: [{ mimeType: 'text/plain; charset="utf-8"', content: toBase64Body(mail.plain), transferEncoding: "base64" as const }] }
      : { content: mail.text, html: sanitizeForSmtp(mail.html) };
    await Promise.race([
      client.send({ from: `"Orlando Event Venue" <${username}>`, to: mail.to, subject: mail.subject, ...content }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new SmtpTimeout("SMTP timed out")), SMTP_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    try {
      await client.close();
    } catch (_e) {
      // Closing can fail after a good send; that must not trigger a resend.
    }
  }
}

const sendOffice = (m: { subject: string; text: string; html: string }) =>
  sendMail({ to: Deno.env.get("GMAIL_USER") ?? "", ...m });

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

const hhmm = (t: string) => t.slice(0, 5);

// deno-lint-ignore no-explicit-any
function toThread(r: any): ThreadRow {
  return {
    id: r.id, guestName: r.guest_name, firstName: r.first_name, activity: r.activity,
    eventDate: r.event_date, startTime: hhmm(r.start_time), endTime: hhmm(r.end_time),
    guests: r.guests, payout: r.payout === null ? null : Number(r.payout),
    contactEmail: r.contact_email, contactPhone: r.contact_phone, guestRepliedAt: r.guest_replied_at,
    cancelledAt: r.cancelled_at, bookingId: r.booking_id,
    ps01SentAt: r.ps01_sent_at, ps01ClaimedAt: r.ps01_claimed_at,
    ps02SentAt: r.ps02_sent_at, ps02ClaimedAt: r.ps02_claimed_at,
    ps03SentAt: r.ps03_sent_at, ps03ClaimedAt: r.ps03_claimed_at,
    lastAlertAt: r.last_alert_at,
  };
}

async function openRows(db: Db) {
  const from = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return must<Db[]>(
    await db.from("peerspace_bookings").select("*").is("cancelled_at", null).gte("event_date", from).order("booked_at"),
    "read open Peerspace bookings",
  );
}

// ---------------------------------------------------------------------------
// 1. Read new Peerspace emails
// ---------------------------------------------------------------------------

type Kind = PeerspaceEmailKind | "bounce";
interface Candidate { id: string; subject: string; kind: Kind }

async function findCandidates(db: Db): Promise<Candidate[]> {
  const since = new Date(Date.now() - LOOKBACK_MS).toISOString();
  const logged = must<Db[]>(
    await db.from("gmail_draft_log").select("gmail_message_id, subject").eq("from_email", PEERSPACE_SENDER).gte("created_at", since)
      .order("created_at").limit(500),
    "read gmail_draft_log",
  );
  const found = new Map<string, Candidate>();
  for (const r of logged) {
    found.set(r.gmail_message_id, { id: r.gmail_message_id, subject: r.subject ?? "", kind: classifySubject(r.subject ?? "") });
  }
  // A reply Peerspace's mail server refused comes back as a bounce.
  const bounces = must<Db[]>(
    await db.from("gmail_draft_log").select("gmail_message_id, subject").ilike("from_email", "mailer-daemon@%")
      .ilike("snippet", "%reply.peerspace.com%").gte("created_at", since).limit(20),
    "read bounces",
  );
  for (const r of bounces) found.set(r.gmail_message_id, { id: r.gmail_message_id, subject: r.subject ?? "", kind: "bounce" });

  if (new Date().getUTCMinutes() < 5) {
    try {
      const d = await composioRead("GMAIL_FETCH_EMAILS", {
        query: `from:${PEERSPACE_SENDER} newer_than:2d -category:promotions`,
        max_results: 50, verbose: false, include_payload: false,
      });
      for (const m of d?.messages ?? []) {
        if (m?.messageId && !found.has(m.messageId)) {
          found.set(m.messageId, { id: m.messageId, subject: m.subject ?? "", kind: classifySubject(m.subject ?? "") });
        }
      }
    } catch (e) {
      console.error("[peerspace] hourly Gmail check failed (webhook log still used):", errText(e));
    }
  }

  // Bookings first, so a guest's message always finds its booking.
  const order: Record<Kind, number> = { booked: 0, cancelled: 1, message: 2, unknown_booking: 3, bounce: 4, other: 9 };
  return [...found.values()].filter((c) => c.kind !== "other").sort((a, b) => order[a.kind] - order[b.kind]);
}

/** True when this run owns the email. */
async function claimEmail(db: Db, c: Candidate, prev: Db | undefined): Promise<boolean> {
  if (!prev) {
    const rows = must<Db[]>(
      await db.from("peerspace_emails").upsert(
        [{ message_id: c.id, kind: c.kind, subject: c.subject, status: "processing", attempts: 1, claimed_at: nowIso() }],
        { onConflict: "message_id", ignoreDuplicates: true },
      ).select("message_id"),
      "claim email",
    );
    return rows.length > 0;
  }
  const rows = must<Db[]>(
    await db.from("peerspace_emails")
      .update({ status: "processing", attempts: prev.attempts + 1, claimed_at: nowIso() })
      .eq("message_id", c.id).eq("status", prev.status).eq("attempts", prev.attempts).select("message_id"),
    "reclaim email",
  );
  return rows.length > 0;
}

async function handleEmail(db: Db, c: Candidate): Promise<string> {
  if (c.kind === "bounce") {
    await sendOffice(buildReviewEmail(c.subject, "Peerspace did not accept an automatic message. Check the latest booking's thread."));
    return "office told: bounce";
  }

  // Only guests with an open booking matter; other conversations are not read.
  let matches: Db[] = [];
  if (c.kind === "message") {
    const who = nameKey(/^(.+?) sent you a new message$/i.exec(c.subject.trim())?.[1] ?? "");
    matches = (await openRows(db)).filter((r) => nameKey(r.guest_name) === who);
    if (who && matches.length === 0) {
      // Its booking email may still be waiting for a retry: do not lose this one.
      const pending = must<Db[]>(
        await db.from("peerspace_emails").select("subject").eq("kind", "booked").in("status", ["processing", "retry"]),
        "check pending bookings",
      );
      if (pending.some((p) => nameKey((p.subject ?? "").split(" booked your space on ")[0]) === who)) {
        throw new Error("waiting for this guest's booking email");
      }
    }
    if (!who || matches.length === 0) return "no open booking for this guest";
  }

  const m = await composioRead("GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", { message_id: c.id, format: "full" });
  const headers: MailHeader[] = m?.payload?.headers ?? [];
  const body = String(m?.messageText ?? "");
  const subject = String(m?.subject ?? c.subject);
  if (headers.length === 0) throw new Error("Gmail returned the email without headers");
  if (!isAuthenticPeerspace(String(m?.sender ?? ""), headers)) return "ignored: Gmail does not confirm Peerspace sent it";

  if (c.kind === "booked") {
    const parsed = parseBookedEmail(subject, body, headers);
    if (!parsed.ok) {
      await sendOffice(buildReviewEmail(subject, parsed.reason));
      return `office told: ${parsed.reason}`;
    }
    const b = parsed.booking;
    const { error } = await db.from("peerspace_bookings").insert({
      booking_message_id: c.id, guest_name: b.guestName, name_key: nameKey(b.guestName), first_name: b.firstName,
      activity: b.activity, event_date: b.eventDate, start_time: b.startTime, end_time: b.endTime,
      guests: b.guests, payout: b.payout, reply_to: b.replyTo, booked_at: m?.messageTimestamp ?? nowIso(),
    });
    if (error?.code === "23505" && error.message.includes("one_open_idx")) {
      await sendOffice(buildReviewEmail(subject, "this guest already has a booking for the same date and time"));
      return "office told: same booking twice";
    }
    if (error?.code === "23505") return "booking already recorded";
    if (error) throw new Error(`save booking: ${error.message}`);
    return "booking recorded";
  }

  if (c.kind === "message") {
    const msg = parseGuestMessage(subject, body);
    if (msg?.eventDate) {
      matches = matches.filter((r) => r.event_date === msg.eventDate && (!msg.startTime || hhmm(r.start_time) === msg.startTime));
      if (matches.length === 0) return "message is about another date";
    }
    if (!msg || matches.length !== 1) {
      await sendOffice(buildReviewEmail(subject, "could not tell which booking this message is about"));
      return "office told: booking not clear";
    }
    const row = matches[0];
    const contact = extractContact(msg.text);
    must(
      await db.from("peerspace_bookings").update({
        guest_replied_at: m?.messageTimestamp ?? nowIso(),
        contact_email: row.contact_email ?? contact.email,
        contact_phone: row.contact_phone ?? contact.phone,
      }).eq("id", row.id).select("id").single(),
      "save guest contact",
    );
    return `guest replied (email ${contact.email ? "yes" : "no"}, phone ${contact.phone ? "yes" : "no"})`;
  }

  if (c.kind === "cancelled") {
    const text = `${subject}\n${body}`.toLowerCase().replace(/[.’']/g, "");
    const hit = (await openRows(db)).filter((r) => {
      const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
        .format(new Date(`${r.event_date}T12:00:00Z`)).toLowerCase();
      return text.includes(r.name_key) && text.includes(day);
    });
    if (hit.length === 1) {
      must(
        await db.from("peerspace_bookings").update({ cancelled_at: nowIso() }).eq("id", hit[0].id).select("id").single(),
        "mark cancelled",
      );
    }
    await sendOffice(buildReviewEmail(
      subject,
      `It is about a cancellation.${hit.length === 1 ? " Automatic messages to this guest are stopped." : " We could not match it to a guest, so automatic messages are still on. Forward this to Cristian to stop them."} If the booking is in OEV, cancel it there too.`,
    ));
    return hit.length === 1 ? "cancelled, office told" : "office told: cancellation";
  }

  await sendOffice(buildReviewEmail(subject, "It looks like a booking update in a format we have not seen before."));
  return "office told: new format";
}

async function ingest(db: Db) {
  const candidates = await findCandidates(db);
  if (candidates.length === 0) return { read: 0, failed: 0 };
  const seen = must<Db[]>(
    await db.from("peerspace_emails").select("message_id, status, attempts, claimed_at").in("message_id", candidates.map((c) => c.id)),
    "read processed emails",
  );
  const byId = new Map(seen.map((r) => [r.message_id, r]));
  const todo = candidates.filter((c) => {
    const p = byId.get(c.id);
    if (!p) return true;
    const stale = p.status === "processing" && Date.now() - Date.parse(p.claimed_at) > STALE_CLAIM_MS;
    const ready = p.status === "retry" && Date.now() - Date.parse(p.claimed_at) >= retryDelayMs(p.attempts);
    return p.attempts < MAX_EMAIL_ATTEMPTS && (ready || stale);
  }).slice(0, MAX_EMAILS_PER_RUN);

  let read = 0;
  let failed = 0;
  for (const c of todo) {
    const prev = byId.get(c.id);
    if (!(await claimEmail(db, c, prev))) continue;
    const attempt = (prev?.attempts ?? 0) + 1;
    let patch: Record<string, unknown>;
    try {
      patch = { status: "done", detail: await handleEmail(db, c) };
      read++;
    } catch (e) {
      failed++;
      const last = attempt >= MAX_EMAIL_ATTEMPTS;
      console.error(`[peerspace] email ${c.id} attempt ${attempt} failed:`, errText(e));
      patch = { status: last ? "failed" : "retry", detail: errText(e) };
      if (last) {
        try {
          await sendOffice(buildReviewEmail(c.subject, "the email could not be read after several tries"));
        } catch (mailErr) {
          console.error("[peerspace] could not tell the office:", errText(mailErr));
        }
      }
    }
    must(
      await db.from("peerspace_emails").update({ ...patch, done_at: nowIso() }).eq("message_id", c.id).select("message_id").single(),
      "save email result",
    );
  }
  return { read, failed };
}

// ---------------------------------------------------------------------------
// 2 and 3. Guest messages and office alerts
// ---------------------------------------------------------------------------

/** Finds the External booking someone entered for this guest. */
async function linkBooking(db: Db, row: Db): Promise<void> {
  const rows = must<Db[]>(
    await db.from("bookings").select("id, full_name, email, start_time").eq("booking_origin", "external")
      .eq("event_date", row.event_date).not("status", "in", "(cancelled,declined)"),
    "look up External booking",
  );
  const hit = rows.find((b) =>
    (row.contact_email && (b.email ?? "").toLowerCase() === row.contact_email) ||
    ((b.full_name ?? "").toLowerCase().split(" ")[0] === row.first_name.toLowerCase() && hhmm(b.start_time ?? "") === hhmm(row.start_time))
  );
  if (!hit) return;
  must(
    await db.from("peerspace_bookings").update({ booking_id: hit.id }).eq("id", row.id).is("booking_id", null).select("id"),
    "link booking",
  );
  row.booking_id = hit.id;
}

async function sendToGuest(db: Db, row: Db, code: MessageCode): Promise<boolean> {
  const claimed = `${code}_claimed_at`;
  const won = must<Db[]>(
    await db.from("peerspace_bookings").update({ [claimed]: nowIso(), send_attempts: row.send_attempts + 1 })
      .eq("id", row.id).is(claimed, null).is("cancelled_at", null).select("id"),
    `claim ${code}`,
  );
  if (won.length === 0) return false;
  row.send_attempts++;
  row[claimed] = nowIso();
  try {
    const [y, m, d] = row.event_date.split("-");
    await sendMail({
      to: row.reply_to,
      subject: `Re: ${row.guest_name} booked your space on ${m}/${d}/${y}`,
      plain: guestMessage(code, toThread(row)),
    });
  } catch (e) {
    console.error(`[peerspace] ${code} for ${row.id} failed:`, errText(e));
    // In doubt, keep the claim: the office is asked to check the thread.
    if (notDelivered(e) && row.send_attempts < MAX_SEND_ATTEMPTS) {
      must(await db.from("peerspace_bookings").update({ [claimed]: null }).eq("id", row.id).select("id"), `release ${code}`);
      row[claimed] = null;
    }
    return false;
  }
  const sentAt = nowIso();
  must(
    await db.from("peerspace_bookings").update({ [`${code}_sent_at`]: sentAt, send_attempts: 0 }).eq("id", row.id).select("id").single(),
    `record ${code}`,
  );
  row[`${code}_sent_at`] = sentAt;
  row.send_attempts = 0;
  return true;
}

async function alertOffice(db: Db, row: Db): Promise<boolean> {
  const t = toThread(row);
  const reason = officeReason(t, Date.now());
  if (!reason || !alertDue(t, reason, row.last_alert_reason, Date.now())) return false;
  const claim = db.from("peerspace_bookings").update({ last_alert_at: nowIso(), last_alert_reason: reason }).eq("id", row.id);
  const won = must<Db[]>(
    await (row.last_alert_at ? claim.eq("last_alert_at", row.last_alert_at) : claim.is("last_alert_at", null)).select("id"),
    "claim alert",
  );
  if (won.length === 0) return false;
  try {
    await sendOffice(buildOfficeEmail(reason, t));
    return true;
  } catch (e) {
    console.error(`[peerspace] office alert for ${row.id} failed:`, errText(e));
    if (e instanceof SmtpTimeout) return false; // may have arrived; tomorrow's reminder covers it
    must(
      await db.from("peerspace_bookings").update({ last_alert_at: row.last_alert_at, last_alert_reason: row.last_alert_reason })
        .eq("id", row.id).select("id"),
      "release alert",
    );
    return false;
  }
}

serve(withBuild(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const db: Db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const auth = await authorizeInternalCaller(req, db, { allowAdmin: true });
  if (!auth.ok) return callerRefusal(auth, corsHeaders);

  const errors: string[] = [];
  let emails = { read: 0, failed: 0 };
  try {
    emails = await ingest(db);
  } catch (e) {
    errors.push(`emails: ${errText(e)}`);
  }

  const sent: string[] = [];
  let alerts = 0;
  try {
    for (const row of await openRows(db)) {
      try {
        if (!row.booking_id) await linkBooking(db, row);
        const code = dueMessage(toThread(row), Date.now());
        if (code && await sendToGuest(db, row, code)) sent.push(code);
        if (await alertOffice(db, row)) alerts++;
      } catch (e) {
        // One bad booking must not hold back the others.
        errors.push(`booking ${row.id}: ${errText(e)}`);
      }
    }
  } catch (e) {
    errors.push(`bookings: ${errText(e)}`);
  }

  if (errors.length) console.error("[peerspace]", errors.join(" | "));
  return json({ ok: errors.length === 0, emails, sent, alerts, errors }, errors.length ? 500 : 200);
}));
