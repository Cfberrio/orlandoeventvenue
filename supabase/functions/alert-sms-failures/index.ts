// alert-sms-failures: emails the office when a text to a guest fails.
// ClickUp 1dfqjx6x6zd (Luis, 12/04). Logic and copy: _shared/sms-failure.ts.
//
// Callers: pg_cron every 15 min (internal secret), service role, or a
// signed-in admin. Each run reads GHL conversations whose last message is
// inside the lookback window, keeps outbound SMS marked failed/undelivered,
// claims each GHL message id once in public.sms_failure_alerts (insert with
// ON CONFLICT DO NOTHING; the rows that come back are ours), and sends the
// office one summary email. A failed send deletes the claim so the next run
// retries. If GHL cannot be read, the office gets one "alerts are not
// working" email per day (claimed as monitor:YYYY-MM-DD in the same table).

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { withBuild } from "../_shared/build-info.ts";
import {
  authorizeInternalCaller,
  callerRefusal,
} from "../_shared/caller-auth.ts";
import { sanitizeForSmtp } from "../_shared/email-layout.ts";
import {
  type BookingMatch,
  buildMonitorBrokenEmail,
  buildSmsFailureEmail,
  type GhlMessage,
  isRecentFailedSms,
  phoneKey,
  SMS_FAILURE_LOOKBACK_MS,
  type SmsFailure,
  toFailure,
} from "../_shared/sms-failure.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-sync-secret",
};

const GHL_BASE = "https://services.leadconnectorhq.com";
// OEV sub-account. GHL_LOCATION_ID wins when set.
const DEFAULT_LOCATION_ID = "fSCCE6NpjF7cR5GgzIA0";
const MAX_CONVERSATION_PAGES = 2;
// Stop scanning after this long and process what was found; the edge
// wall-clock and the 60 s pg_net timeout must never cut a run mid-claim.
const SCAN_DEADLINE_MS = 40_000;
const MESSAGE_FETCH_CONCURRENCY = 5;
// A claim with no emailed_at older than this was left by a killed run.
const STALE_CLAIM_MS = 30 * 60 * 1000;
const SMTP_TIMEOUT_MS = 20_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

class GhlError extends Error {}

/** First configured private-integration token that has conversations scope. */
function ghlTokens(): string[] {
  const keys = [
    "GHL_CONVERSATIONS_TOKEN",
    "GHL_PRIVATE_INTEGRATION_TOKEN",
    "GHL_PRIVATE_API_KEY",
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of keys) {
    const v = (Deno.env.get(k) ?? "").trim();
    if (v && !seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

async function ghlGet(
  token: string,
  path: string,
  params: Record<string, string>,
): Promise<unknown> {
  const url = `${GHL_BASE}${path}?${new URLSearchParams(params)}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Version: "2021-07-28",
        Accept: "application/json",
      },
    });
    if (res.status === 429 || res.status >= 500) {
      await res.body?.cancel();
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    if (!res.ok) {
      const text = (await res.text()).slice(0, 200);
      throw new GhlError(
        `GHL ${
          path.split("/").slice(0, 3).join("/")
        } returned ${res.status}: ${text}`,
      );
    }
    return await res.json();
  }
  throw new GhlError(`GHL ${path} kept failing (429/5xx) after 3 attempts`);
}

interface Conversation {
  id: string;
  contactName?: string;
  fullName?: string;
  lastMessageDate?: number;
}

interface ScanResult {
  failures: SmsFailure[];
  scanned: number;
  skipped: number;
}

async function findFailures(
  token: string,
  locationId: string,
  sinceMs: number,
  startedAt: number,
): Promise<ScanResult> {
  const conversations: Conversation[] = [];
  let startAfter: number | undefined;
  for (let page = 0; page < MAX_CONVERSATION_PAGES; page++) {
    const params: Record<string, string> = {
      locationId,
      limit: "100",
      sort: "desc",
      sortBy: "last_message_date",
    };
    if (startAfter) params.startAfterDate = String(startAfter);
    const data = await ghlGet(token, "/conversations/search", params) as {
      conversations?: Conversation[];
    };
    const batch = data.conversations ?? [];
    let reachedOld = false;
    for (const c of batch) {
      if ((c.lastMessageDate ?? 0) < sinceMs) {
        reachedOld = true;
        break;
      }
      conversations.push(c);
    }
    if (reachedOld || batch.length < 100) break;
    startAfter = batch[batch.length - 1].lastMessageDate;
  }

  // One bad conversation (deleted, odd, rate-limited) must not hide the
  // failures in the others: each fetch is isolated and counted as skipped.
  const failures: SmsFailure[] = [];
  let scanned = 0;
  let skipped = 0;
  let firstError: unknown = null;
  for (let i = 0; i < conversations.length; i += MESSAGE_FETCH_CONCURRENCY) {
    if (Date.now() - startedAt > SCAN_DEADLINE_MS) {
      skipped += conversations.length - i;
      console.error(
        `[sms-alert] scan deadline hit; ${
          conversations.length - i
        } conversations left for the next run`,
      );
      break;
    }
    const chunk = conversations.slice(i, i + MESSAGE_FETCH_CONCURRENCY);
    const results = await Promise.allSettled(
      chunk.map((c) =>
        ghlGet(token, `/conversations/${encodeURIComponent(c.id)}/messages`, {
          limit: "50",
        })
      ),
    );
    results.forEach((r, j) => {
      const c = chunk[j];
      if (r.status === "rejected") {
        skipped++;
        firstError ??= r.reason;
        console.error(`[sms-alert] conversation ${c.id} skipped:`, r.reason);
        return;
      }
      scanned++;
      const data = r.value as { messages?: { messages?: GhlMessage[] } };
      for (const m of data.messages?.messages ?? []) {
        if (isRecentFailedSms(m, sinceMs)) {
          failures.push(toFailure(m, c.contactName || c.fullName || null));
        }
      }
    });
  }
  // Every conversation failing means the token or GHL is broken, not one
  // conversation: let the caller try the next token / report the monitor.
  if (conversations.length > 0 && scanned === 0 && firstError) throw firstError;
  return { failures, scanned, skipped };
}

async function sendOfficeEmail(
  mail: { subject: string; text: string; html: string },
): Promise<"sent" | string> {
  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!gmailUser || !gmailPassword) return "Gmail credentials not configured";
  const client = new SMTPClient({
    connection: {
      hostname: "smtp.gmail.com",
      port: 465,
      tls: true,
      auth: { username: gmailUser, password: gmailPassword },
    },
  });
  let sent = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      client.send({
        from: gmailUser,
        to: gmailUser, // office inbox, same as the low rating alert
        subject: mail.subject,
        content: mail.text,
        html: sanitizeForSmtp(mail.html),
      }),
      new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(`SMTP send timed out after ${SMTP_TIMEOUT_MS} ms`),
            ),
          SMTP_TIMEOUT_MS,
        );
      }),
    ]);
    sent = true;
  } catch (err) {
    return `SMTP send failed: ${
      err instanceof Error ? err.message : String(err)
    }`;
  } finally {
    clearTimeout(timer);
    // Delivered but closing failed: still "sent", or the next run resends.
    try {
      await client.close();
    } catch (closeErr) {
      if (sent) {
        console.error("[sms-alert] SMTP close failed after send:", closeErr);
      }
    }
  }
  return "sent";
}

serve(withBuild(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const auth = await authorizeInternalCaller(req, supabase, {
    allowAdmin: true,
  });
  if (!auth.ok) return callerRefusal(auth, corsHeaders);

  const startedAt = Date.now();
  const locationId = (Deno.env.get("GHL_LOCATION_ID") ?? "").trim() ||
    DEFAULT_LOCATION_ID;
  const sinceMs = startedAt - SMS_FAILURE_LOOKBACK_MS;

  // 0. Self-heal: a run killed between claim and email (wall-clock, crash)
  //    leaves a claim with no emailed_at. Free it so the failure is retried.
  //    Worst case is a rare duplicate email, never a lost alert.
  const { error: reapError } = await supabase
    .from("sms_failure_alerts")
    .delete()
    .is("emailed_at", null)
    .lt("claimed_at", new Date(startedAt - STALE_CLAIM_MS).toISOString());
  if (reapError) {
    console.error(
      "[sms-alert] stale-claim cleanup failed (continuing):",
      reapError,
    );
  }

  // 1. Read GHL. Try each configured token; a 401/403 moves to the next one.
  const tokens = ghlTokens();
  let scan: ScanResult | null = null;
  let readError = tokens.length === 0
    ? "No GHL token configured (GHL_CONVERSATIONS_TOKEN)"
    : "";
  for (const token of tokens) {
    try {
      scan = await findFailures(token, locationId, sinceMs, startedAt);
      break;
    } catch (err) {
      readError = err instanceof Error ? err.message : String(err);
      console.error("[sms-alert] GHL read failed with one token:", readError);
    }
  }

  if (scan === null) {
    // Tell the office once per Orlando day that the monitor itself is down.
    const day = new Date().toLocaleDateString("en-CA", {
      timeZone: "America/New_York",
    });
    const { data: claimed, error: claimError } = await supabase
      .from("sms_failure_alerts")
      .upsert(
        [{
          message_id: `monitor:${day}`,
          conversation_id: "-",
          error_text: readError.slice(0, 500),
          kind: "monitor",
        }],
        { onConflict: "message_id", ignoreDuplicates: true },
      )
      .select("message_id");
    if (claimError) {
      console.error("[sms-alert] monitor claim failed:", claimError);
      return json(
        { ok: false, error: "ghl_unreadable", detail: readError },
        502,
      );
    }
    if (claimed && claimed.length > 0) {
      const result = await sendOfficeEmail(buildMonitorBrokenEmail(readError));
      if (result !== "sent") {
        const { error } = await supabase.from("sms_failure_alerts").delete().eq(
          "message_id",
          `monitor:${day}`,
        );
        if (error) {
          console.error("[sms-alert] could not release monitor claim:", error);
        }
        console.error("[sms-alert] monitor email failed:", result);
      } else {
        const { error } = await supabase
          .from("sms_failure_alerts")
          .update({ emailed_at: new Date().toISOString() })
          .eq("message_id", `monitor:${day}`);
        if (error) {
          console.error(
            "[sms-alert] monitor emailed_at update failed (email was sent):",
            error,
          );
        }
      }
    }
    return json({ ok: false, error: "ghl_unreadable", detail: readError }, 502);
  }

  const { failures, scanned, skipped } = scan;
  if (failures.length === 0) {
    return json({ ok: true, failures: 0, alerted: 0, scanned, skipped });
  }

  // 2. Claim the ones not alerted yet.
  const rows = failures.map((f) => ({
    message_id: f.messageId,
    conversation_id: f.conversationId,
    contact_id: f.contactId,
    contact_name: f.contactName,
    to_phone: f.to,
    status: f.status,
    error_code: f.errorCode,
    error_text: f.errorText.slice(0, 500),
    source: f.source,
    body_preview: f.bodyPreview,
    sent_at: f.sentAt,
    kind: "sms",
  }));
  const { data: claimed, error: claimError } = await supabase
    .from("sms_failure_alerts")
    .upsert(rows, { onConflict: "message_id", ignoreDuplicates: true })
    .select("message_id");
  if (claimError) {
    console.error("[sms-alert] claim failed:", claimError);
    return json({ ok: false, error: "claim_failed" }, 500);
  }
  const claimedIds = new Set(
    (claimed ?? []).map((r: { message_id: string }) => r.message_id),
  );
  const fresh = failures.filter((f) => claimedIds.has(f.messageId));
  if (fresh.length === 0) {
    return json({ ok: true, failures: failures.length, alerted: 0 });
  }

  const freshIds = fresh.map((f) => f.messageId);
  const release = async (why: string) => {
    console.error(`[sms-alert] releasing ${freshIds.length} claims: ${why}`);
    const { error } = await supabase.from("sms_failure_alerts").delete().in(
      "message_id",
      freshIds,
    );
    if (error) console.error("[sms-alert] could not release claims:", error);
  };

  let mail: { subject: string; text: string; html: string };
  try {
    // 3. Match each number to a booking (best effort; no match is fine).
    const keys = new Set(
      fresh.map((f) => phoneKey(f.to)).filter((k): k is string => !!k),
    );
    const byPhone = new Map<string, BookingMatch>();
    if (keys.size > 0) {
      const fromDate = new Date(Date.now() - 120 * 86_400_000).toISOString()
        .slice(0, 10);
      const { data: bookings, error: bookingsError } = await supabase
        .from("bookings")
        .select("id, reservation_number, full_name, event_date, phone")
        .gte("event_date", fromDate)
        .order("event_date", { ascending: true })
        .limit(1000);
      if (bookingsError) {
        console.error(
          "[sms-alert] booking lookup failed (alert goes out without it):",
          bookingsError,
        );
      } else {
        const today = new Date().toISOString().slice(0, 10);
        for (const b of bookings ?? []) {
          const k = phoneKey(b.phone);
          if (!k || !keys.has(k)) continue;
          const prev = byPhone.get(k);
          // Prefer the nearest upcoming event over a past one.
          const better = !prev ||
            ((prev.event_date ?? "") < today && (b.event_date ?? "") >= today);
          if (better) {
            byPhone.set(k, {
              id: b.id,
              reservation_number: b.reservation_number,
              full_name: b.full_name,
              event_date: b.event_date,
            });
          }
        }
      }
    }

    // 4. One email for the batch, oldest first.
    fresh.sort((a, b) => a.sentAt.localeCompare(b.sentAt));
    mail = buildSmsFailureEmail(
      fresh.map((f) => ({
        failure: f,
        booking: byPhone.get(phoneKey(f.to) ?? "") ?? null,
      })),
      locationId,
    );
  } catch (err) {
    await release(
      `building the alert threw: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return json({ ok: false, error: "build_failed" }, 500);
  }
  const result = await sendOfficeEmail(mail);
  if (result !== "sent") {
    await release(result);
    return json({ ok: false, error: "email_failed" }, 500);
  }

  const { error: markError } = await supabase
    .from("sms_failure_alerts")
    .update({ emailed_at: new Date().toISOString() })
    .in("message_id", freshIds);
  if (markError) {
    console.error(
      "[sms-alert] emailed_at update failed (alert was sent):",
      markError,
    );
  }

  console.log(
    `[sms-alert] alerted ${fresh.length} failed SMS:`,
    fresh.map((f) => `${f.to} ${f.errorCode}`).join(", "),
  );
  return json({
    ok: true,
    failures: failures.length,
    alerted: fresh.length,
    scanned,
    skipped,
  });
}));
