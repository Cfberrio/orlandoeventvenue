// send-push — delivers the OEV Ops push outbox: APNs for iPhones, FCM for Android.
//
// Woken by the database (_kick_push, a secretless net.http_post after a row is
// queued) and by the 9 AM cron. Public at the gateway (verify_jwt = false) on
// purpose: the request body is ignored. Everything sent comes from rows the
// database wrote (push_outbox), so a stranger calling this can only make it
// process the queue sooner; it can never choose a recipient or a message. Each
// run claims at most 20 rows atomically (claim_push_outbox, FOR UPDATE SKIP
// LOCKED), so two calls at once never send the same row twice.
//
// Secrets (set by Cristian in Lovable Cloud, never in code): APNS_KEY_P8,
// APNS_KEY_ID, APNS_TEAM_ID. The topic is fixed to com.trellis.oev
// (OEV_APNS_TOPIC): an APNS_BUNDLE_ID secret is ignored, since a copied value
// could point at another app. Android: FCM_SERVICE_ACCOUNT (the Firebase
// service-account JSON). The two providers are independent: a missing or bad
// secret of one never stops the other.
//
// Missing or bad secrets: rows go to 'failed' with the reason and are retried
// (up to 3 attempts, 30 minutes apart, while under a day old). A user with two
// phones is retried only on the one that missed it (delivered_device_ids).

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import {
  type ApnsEnvironment,
  type ApnsOutcome,
  buildApnsRequest,
  buildPushPayload,
  classifyApnsResponse,
  createApnsJwt,
  isRetryableStatus,
  OEV_PUSH_APP_ID,
  settleDelivery,
  tokenTail,
} from "../_shared/apns.ts";
import {
  buildFcmMessage,
  buildFcmRequest,
  buildTokenRequest,
  classifyFcmResponse,
  createGoogleAssertion,
  parseServiceAccount,
} from "../_shared/fcm.ts";

const LABEL = "[send-push]";
const CLAIM_LIMIT = 20;
const PROVIDER_TIMEOUT_MS = 5_000;
const RETRY_DELAY_MS = 1_000;
// Well under the edge function wall clock: rows not started by then go back
// to 'pending' for the next kick (the 10-minute sweep) instead of being
// killed mid-run and left 'sending'.
const RUN_DEADLINE_MS = 60_000;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

type OutboxRow = {
  id: string;
  user_id: string;
  title: string;
  body: string;
  path: string;
  /** Devices that got this push in an earlier run. Absent before migration 20261224180000. */
  delivered_device_ids?: string[] | null;
};
type Device = { id: string; platform: "ios" | "android"; push_token: string; environment: ApnsEnvironment };

type Classify = (status: number, body: unknown) => ApnsOutcome;
const classifyApns: Classify = (status, body) =>
  classifyApnsResponse(status, (body as { reason?: string } | null)?.reason ?? null);

async function sendOnce(
  url: string,
  init: RequestInit,
  classify: Classify,
): Promise<{ status: number; outcome: ApnsOutcome }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    let body: unknown = null;
    if (res.status === 200) await res.body?.cancel();
    else body = await res.json().catch(() => null);
    return { status: res.status, outcome: classify(res.status, body) };
  } catch (e) {
    return { status: 0, outcome: { ok: false, deactivate: false, reason: `network: ${String(e).slice(0, 120)}` } };
  } finally {
    clearTimeout(timer);
  }
}

/** Service account -> OAuth access token. Reasons never quote the secret. */
async function loadFcmAccess(): Promise<{ projectId: string; accessToken: string } | { problem: string }> {
  const raw = Deno.env.get("FCM_SERVICE_ACCOUNT") ?? "";
  if (!raw.trim()) return { problem: "FCM secret missing: FCM_SERVICE_ACCOUNT" };
  let projectId: string;
  let assertion: string;
  try {
    const account = parseServiceAccount(raw);
    projectId = account.projectId;
    assertion = await createGoogleAssertion(account, Math.floor(Date.now() / 1000));
  } catch (e) {
    console.error(`${LABEL} FCM service account unusable`, e instanceof Error ? e.name : "error");
    return { problem: "FCM_SERVICE_ACCOUNT is not a valid service-account JSON" };
  }
  const { url, init } = buildTokenRequest(assertion);
  let problem = "FCM token request failed";
  for (let i = 0; i < 2; i++) {
    if (i > 0) await new Promise((res) => setTimeout(res, RETRY_DELAY_MS));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      const body = (await res.json().catch(() => null)) as { access_token?: string; error?: string } | null;
      if (res.status === 200 && body?.access_token) return { projectId, accessToken: body.access_token };
      problem = `FCM token request: HTTP ${res.status} ${body?.error ?? ""}`.trim();
      if (!isRetryableStatus(res.status)) break;
    } catch (e) {
      problem = `FCM token request: network ${e instanceof Error ? e.name : "error"}`;
    } finally {
      clearTimeout(timer);
    }
  }
  return { problem };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { ok: false, error: "method_not_allowed" });
  await req.body?.cancel();

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const startedAt = Date.now();
  const { data: claimed, error: claimError } = await supabase.rpc("claim_push_outbox", { p_limit: CLAIM_LIMIT });
  if (claimError) {
    console.error(`${LABEL} claim failed:`, claimError.message);
    return json(500, { ok: false, error: "claim_failed" });
  }
  const rows = (claimed ?? []) as OutboxRow[];
  if (rows.length === 0) return json(200, { ok: true, claimed: 0 });

  const finish = async (
    id: string,
    status: "sent" | "partial" | "failed" | "no_devices",
    attempted: number,
    ok: number,
    lastError: string | null,
    deliveredIds: string[] = [],
  ) => {
    const save = (extra: { delivered_device_ids?: string[] }) => supabase
      .from("push_outbox")
      .update({
        status,
        devices_attempted: attempted,
        devices_ok: ok,
        last_error: lastError,
        ...extra,
        sent_at: status === "sent" || status === "partial" ? new Date().toISOString() : null,
      })
      .eq("id", id)
      .eq("status", "sending");
    const extra = deliveredIds.length ? { delivered_device_ids: deliveredIds } : {};
    let { error } = await save(extra);
    // Once more for a passing error: without the ids, a retry would push again
    // to the phones that already got it.
    if (error) ({ error } = await save(extra));
    // A row left in 'sending' is sent again, so the status is saved even when
    // the column is missing (function deployed before migration 20261224180000).
    if (error && deliveredIds.length) ({ error } = await save({}));
    if (error) console.error(`${LABEL} could not mark ${id} ${status}:`, error.message);
  };

  // One provider JWT per run, reused for every device.
  const keyP8 = Deno.env.get("APNS_KEY_P8") ?? "";
  const keyId = (Deno.env.get("APNS_KEY_ID") ?? "").trim();
  const teamId = (Deno.env.get("APNS_TEAM_ID") ?? "").trim();
  let jwt: string | null = null;
  let providerProblem: string | null = null;
  const missing = [!keyP8.trim() && "APNS_KEY_P8", !keyId && "APNS_KEY_ID", !teamId && "APNS_TEAM_ID"].filter(Boolean);
  if (missing.length) {
    providerProblem = `APNs secrets missing: ${missing.join(", ")}`;
  } else {
    try {
      jwt = await createApnsJwt({ keyP8, keyId, teamId }, Math.floor(Date.now() / 1000));
    } catch (e) {
      console.error(`${LABEL} APNs key unusable`, e instanceof Error ? e.name : "error");
      providerProblem = "APNs key unusable: APNS_KEY_P8 is not a valid .p8 key";
    }
  }

  // One Google access token per run, asked for only when an Android phone is
  // in the queue. The promise is shared, so parallel devices wait for the same one.
  type FcmAccess = { projectId: string; accessToken: string } | { problem: string };
  let fcmPromise: Promise<FcmAccess> | null = null;
  const fcmAccess = (): Promise<FcmAccess> => (fcmPromise ??= loadFcmAccess());

  const results: Record<string, number> = { sent: 0, partial: 0, failed: 0, no_devices: 0, released: 0 };
  for (const row of rows) {
    if (Date.now() - startedAt > RUN_DEADLINE_MS) {
      const { error } = await supabase
        .from("push_outbox")
        .update({ status: "pending" })
        .eq("id", row.id)
        .eq("status", "sending");
      if (error) console.error(`${LABEL} could not release ${row.id}:`, error.message);
      results.released++;
      continue;
    }
    const { data: devices, error: devicesError } = await supabase
      .from("push_device")
      .select("id, platform, push_token, environment")
      .eq("user_id", row.user_id)
      .eq("app_id", OEV_PUSH_APP_ID)
      .in("platform", ["ios", "android"])
      .eq("active", true);
    if (devicesError) {
      console.error(`${LABEL} device read failed for ${row.id}:`, devicesError.message);
      await finish(row.id, "failed", 0, 0, `device read: ${devicesError.message}`);
      results.failed++;
      continue;
    }
    const list = (devices ?? []) as Device[];
    if (list.length === 0) {
      await finish(row.id, "no_devices", 0, 0, null);
      results.no_devices++;
      continue;
    }
    const payload = buildPushPayload({ title: row.title, body: row.body, path: row.path });
    const delivered = row.delivered_device_ids ?? [];
    const outcomes = new Map<string, ApnsOutcome>();
    // A user's devices (usually one) are sent in parallel.
    await Promise.all(list.filter((d) => !delivered.includes(d.id)).map(async (device) => {
      const android = device.platform === "android";
      let request: { url: string; init: RequestInit };
      if (android) {
        const fcm = await fcmAccess();
        if ("problem" in fcm) {
          outcomes.set(device.id, { ok: false, deactivate: false, reason: fcm.problem });
          return;
        }
        request = buildFcmRequest({
          projectId: fcm.projectId,
          accessToken: fcm.accessToken,
          message: buildFcmMessage({
            token: device.push_token,
            title: row.title,
            body: row.body,
            path: row.path,
            tag: row.id,
          }),
        });
      } else {
        if (!jwt) {
          outcomes.set(device.id, { ok: false, deactivate: false, reason: providerProblem ?? "APNs unavailable" });
          return;
        }
        request = buildApnsRequest({
          token: device.push_token,
          environment: device.environment,
          jwt,
          payload,
          nowSeconds: Math.floor(Date.now() / 1000),
        });
      }
      const { url, init } = request;
      const classify = android ? classifyFcmResponse : classifyApns;
      let attempt = await sendOnce(url, init, classify);
      if (!attempt.outcome.ok && isRetryableStatus(attempt.status)) {
        await new Promise((res) => setTimeout(res, RETRY_DELAY_MS));
        attempt = await sendOnce(url, init, classify);
      }
      const outcome = attempt.outcome;
      if (!outcome.ok && outcome.deactivate) {
        // Only the exact token Apple or Google rejected is retired.
        const { error } = await supabase
          .from("push_device")
          .update({ active: false, deactivated_reason: `${android ? "fcm" : "apns"}:${outcome.reason}`, updated_at: new Date().toISOString() })
          .eq("id", device.id)
          .eq("push_token", device.push_token);
        if (error) console.error(`${LABEL} deactivate failed`, tokenTail(device.push_token), error.message);
        else console.log(`${LABEL} deactivated`, tokenTail(device.push_token), outcome.reason);
      }
      outcomes.set(device.id, outcome);
    }));
    const done = settleDelivery(list.map((d) => d.id), delivered, outcomes);
    await finish(row.id, done.status, list.length, done.ok, done.lastError, done.deliveredIds);
    results[done.status]++;
  }

  console.log(`${LABEL} claimed ${rows.length}:`, JSON.stringify(results));
  return json(200, { ok: true, claimed: rows.length, ...results });
});
