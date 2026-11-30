// send-push — delivers the OEV Ops push outbox over APNs (phase 5b).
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
// could point at another app.
//
// Missing or bad secrets: rows go to 'failed' with the reason and are retried
// (up to 3 attempts, 30 minutes apart, while under a day old).

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import {
  type ApnsEnvironment,
  type ApnsOutcome,
  buildApnsRequest,
  buildPushPayload,
  classifyApnsResponse,
  createApnsJwt,
  deliveryStatus,
  isRetryableStatus,
  OEV_PUSH_APP_ID,
  tokenTail,
} from "../_shared/apns.ts";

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

type OutboxRow = { id: string; user_id: string; title: string; body: string; path: string };
type Device = { id: string; push_token: string; environment: ApnsEnvironment };

async function sendOnce(url: string, init: RequestInit): Promise<{ status: number; outcome: ApnsOutcome }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    let reason: string | null = null;
    if (res.status === 200) await res.body?.cancel();
    else reason = ((await res.json().catch(() => null)) as { reason?: string } | null)?.reason ?? null;
    return { status: res.status, outcome: classifyApnsResponse(res.status, reason) };
  } catch (e) {
    return { status: 0, outcome: { ok: false, deactivate: false, reason: `network: ${String(e).slice(0, 120)}` } };
  } finally {
    clearTimeout(timer);
  }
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
  ) => {
    const { error } = await supabase
      .from("push_outbox")
      .update({
        status,
        devices_attempted: attempted,
        devices_ok: ok,
        last_error: lastError,
        sent_at: status === "sent" || status === "partial" ? new Date().toISOString() : null,
      })
      .eq("id", id)
      .eq("status", "sending");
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
      .select("id, push_token, environment")
      .eq("user_id", row.user_id)
      .eq("app_id", OEV_PUSH_APP_ID)
      .eq("platform", "ios")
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
    if (!jwt) {
      await finish(row.id, "failed", 0, 0, providerProblem);
      results.failed++;
      continue;
    }

    const payload = buildPushPayload({ title: row.title, body: row.body, path: row.path });
    // A user's devices (usually one) are sent in parallel.
    const outcomes = await Promise.all(list.map(async (device) => {
      const { url, init } = buildApnsRequest({
        token: device.push_token,
        environment: device.environment,
        jwt,
        payload,
        nowSeconds: Math.floor(Date.now() / 1000),
      });
      let attempt = await sendOnce(url, init);
      if (!attempt.outcome.ok && isRetryableStatus(attempt.status)) {
        await new Promise((res) => setTimeout(res, RETRY_DELAY_MS));
        attempt = await sendOnce(url, init);
      }
      const outcome = attempt.outcome;
      if (!outcome.ok && outcome.deactivate) {
        // Only the exact token Apple rejected is retired.
        const { error } = await supabase
          .from("push_device")
          .update({ active: false, deactivated_reason: `apns:${outcome.reason}`, updated_at: new Date().toISOString() })
          .eq("id", device.id)
          .eq("push_token", device.push_token);
        if (error) console.error(`${LABEL} deactivate failed`, tokenTail(device.push_token), error.message);
        else console.log(`${LABEL} deactivated`, tokenTail(device.push_token), outcome.reason);
      }
      return outcome;
    }));
    const ok = outcomes.filter((o) => o.ok).length;
    const lastError = outcomes.map((o) => (o.ok ? null : o.reason)).filter(Boolean).pop() ?? null;
    const status = deliveryStatus(list.length, ok);
    await finish(row.id, status, list.length, ok, status === "sent" ? null : lastError);
    results[status]++;
  }

  console.log(`${LABEL} claimed ${rows.length}:`, JSON.stringify(results));
  return json(200, { ok: true, claimed: rows.length, ...results });
});
