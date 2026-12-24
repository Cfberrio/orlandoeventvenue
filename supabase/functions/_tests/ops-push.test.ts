/**
 * OEV Ops push (phase 5b, 2026-11-30).
 *
 * Production locations:
 * - APNs helpers:  supabase/functions/_shared/apns.ts
 * - sender:        supabase/functions/send-push/index.ts
 * - migration:     supabase/migrations/20261201090000_ops_push.sql
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  OEV_APNS_TOPIC,
  apnsHost,
  buildApnsRequest,
  buildPushPayload,
  classifyApnsResponse,
  createApnsJwt,
  deliveryStatus,
  isRetryableStatus,
  safePushPath,
  settleDelivery,
  tokenTail,
} from "../_shared/apns.ts";
import { buildFcmMessage, classifyFcmResponse, createGoogleAssertion, parseServiceAccount } from "../_shared/fcm.ts";

const root = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const migration = read("supabase/migrations/20261201090000_ops_push.sql")
  .split("\n")
  .filter((l) => !l.trim().startsWith("--"))
  .join("\n");
const sender = read("supabase/functions/send-push/index.ts");
const config = read("supabase/config.toml");

const b64url = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

describe("APNs helpers", () => {
  it("signs a provider JWT that verifies with the key's public half", async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
    // Stored the way a multi-line secret often is: literal "\n".
    const p8 = `-----BEGIN PRIVATE KEY-----\\n${pkcs8.match(/.{1,64}/g)!.join("\\n")}\\n-----END PRIVATE KEY-----`;
    const jwt = await createApnsJwt({ keyP8: p8, keyId: "5NQFTP4UU6", teamId: "Y4F76C6B36" }, 1_800_000_000);
    const [h, p, s] = jwt.split(".");
    expect(JSON.parse(b64url(h).toString())).toEqual({ alg: "ES256", kid: "5NQFTP4UU6" });
    expect(JSON.parse(b64url(p).toString())).toEqual({ iss: "Y4F76C6B36", iat: 1_800_000_000 });
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      pair.publicKey,
      b64url(s),
      new TextEncoder().encode(`${h}.${p}`),
    );
    expect(ok).toBe(true);
  });

  it("always targets com.trellis.oev, on the token's own APNs host", () => {
    const dev = buildApnsRequest({ token: "tok", environment: "development", jwt: "j", payload: {}, nowSeconds: 100 });
    const prod = buildApnsRequest({ token: "tok", environment: "production", jwt: "j", payload: {}, nowSeconds: 100 });
    expect(dev.url).toBe("https://api.sandbox.push.apple.com/3/device/tok");
    expect(prod.url).toBe(`${apnsHost("production")}/3/device/tok`);
    const headers = prod.init.headers as Record<string, string>;
    expect(headers["apns-topic"]).toBe(OEV_APNS_TOPIC);
    expect(OEV_APNS_TOPIC).toBe("com.trellis.oev");
    expect(headers["apns-push-type"]).toBe("alert");
    expect(headers["apns-expiration"]).toBe(String(100 + 86_400));
  });

  it("payload carries title, body and a safe in-app path only", () => {
    expect(buildPushPayload({ title: "T", body: "B", path: "/staff/bookings/abc-123" })).toEqual({
      aps: { alert: { title: "T", body: "B" }, sound: "default" },
      path: "/staff/bookings/abc-123",
    });
    expect(buildPushPayload({ title: "T", body: "B", path: "https://evil.example" })).not.toHaveProperty("path");
    expect(safePushPath("/admin/../auth")).toBeNull();
    expect(safePushPath("/book")).toBeNull();
  });

  it("dead tokens are retired; provider problems are not the device's fault", () => {
    expect(classifyApnsResponse(200, null)).toEqual({ ok: true });
    expect(classifyApnsResponse(410, "Unregistered")).toMatchObject({ deactivate: true });
    expect(classifyApnsResponse(400, "BadDeviceToken")).toMatchObject({ deactivate: true });
    expect(classifyApnsResponse(403, "InvalidProviderToken")).toMatchObject({ deactivate: false });
    expect(isRetryableStatus(0) && isRetryableStatus(503) && isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(400)).toBe(false);
    expect(deliveryStatus(0, 0)).toBe("no_devices");
    expect(deliveryStatus(2, 1)).toBe("partial");
    expect(tokenTail("abcdefghijkl")).toBe("…ghijkl");
  });
});

describe("send-push", () => {
  it("is registered public (the DB kick carries no JWT)", () => {
    expect(config).toMatch(/\[functions\.send-push\]\s*\nverify_jwt = false/);
  });

  it("sends only what the outbox holds: claims atomically, ignores the body", () => {
    expect(sender).toContain('rpc("claim_push_outbox"');
    expect(sender).toContain("await req.body?.cancel()");
    expect(sender).not.toMatch(/req\.json\(\)/);
  });

  it("stops starting rows before the wall clock and hands them back as pending", () => {
    expect(sender).toContain("RUN_DEADLINE_MS = 60_000");
    expect(sender).toMatch(/update\(\{ status: "pending" \}\)/);
  });

  it("finishes a row only from 'sending' and checks every write's error", () => {
    expect(sender).toContain('.eq("status", "sending")');
    const writes = sender.match(/\.update\(/g)?.length ?? 0;
    const checks = sender.match(/if \(error\) console\.error/g)?.length ?? 0;
    expect(writes).toBe(3); // finish, release after the deadline, retire a dead token
    expect(checks).toBe(writes);
  });

  it("never reads the topic from a secret and never logs a full token or key", () => {
    expect(sender).not.toContain("APNS_BUNDLE_ID\")");
    const tokenLogs = sender.split("\n").filter((l) => /console\.\w+\(/.test(l) && l.includes("push_token"));
    expect(tokenLogs.length).toBeGreaterThan(0);
    for (const line of tokenLogs) expect(line).toContain("tokenTail(device.push_token)");
    expect(sender).not.toMatch(/console\.\w+\([^)]*keyP8/);
  });
});

describe("push migration", () => {
  it("device registry: own rows only, writes through the two RPCs", () => {
    expect(migration).toContain("ALTER TABLE public.push_device ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("USING (user_id = auth.uid())");
    expect(migration).toMatch(/REVOKE ALL ON public\.push_device FROM PUBLIC, anon, authenticated;/);
    expect(migration).toMatch(/GRANT SELECT ON public\.push_device TO authenticated;/);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.register_push_device\(text, text, text, text\) FROM PUBLIC, anon;/);
  });

  it("outbox is service-role only and claimed with SKIP LOCKED", () => {
    expect(migration).toContain("ALTER TABLE public.push_outbox ENABLE ROW LEVEL SECURITY");
    expect(migration).toMatch(/REVOKE ALL ON public\.push_outbox FROM PUBLIC, anon, authenticated;/);
    expect(migration).toContain("FOR UPDATE SKIP LOCKED");
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.claim_push_outbox\(integer\) TO service_role;/);
    expect(migration).toContain("ON CONFLICT (dedupe_key) DO NOTHING");
  });

  it("a push problem can never fail the booking update", () => {
    const trigger = migration.slice(
      migration.indexOf("FUNCTION public.tg_booking_payment_push()"),
      migration.indexOf("CREATE TRIGGER booking_payment_push"),
    );
    expect(trigger).toContain("EXCEPTION WHEN OTHERS");
    expect(trigger).toContain("RETURN NULL");
    expect(migration).toContain("AFTER UPDATE OF payment_status ON public.bookings");
  });

  it("lock-screen text never carries client data or money", () => {
    const pushes = migration.slice(migration.indexOf("FUNCTION public.tg_booking_payment_push()"));
    // reservation_number too: /accesscode turns it into contact details and the door code.
    for (const field of ["full_name", "email", "phone", "total_amount", "balance_amount", "deposit_amount", "company", "reservation_number", "event_type_other"]) {
      expect(pushes, field).not.toMatch(new RegExp(`NEW\\.${field}|b\\.${field}`));
    }
  });

  it("9 AM Orlando reminder: cron at both UTC hours, guarded by the Orlando hour, deduped by date", () => {
    expect(migration).toContain("'0 13,14 * * *'");
    expect(migration).toContain("extract(hour FROM v_now) <> 9");
    expect(migration).toContain("'staff_tomorrow:' || v_tomorrow::text");
    expect(migration).toContain("a.response_status IS DISTINCT FROM 'rejected'");
  });

  it("tomorrow counts real bookings only (no unpaid leads)", () => {
    const fn = migration.slice(migration.indexOf("FUNCTION public.queue_tomorrow_push"));
    expect(fn.match(/payment_status::text NOT IN \('pending', 'failed', 'refunded'\)/g)?.length).toBe(2);
  });

  it("follow-up: pending/invoiced/failed -> paid is a new booking; refunded and cancelled never push", () => {
    const fix = read("supabase/migrations/20261201100000_push_trigger_unpaid_origin.sql")
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    expect(fix).toContain("COALESCE(OLD.payment_status::text, 'pending') IN ('pending', 'invoiced', 'failed')");
    expect(fix).not.toMatch(/IN \([^)]*'refunded'[^)]*\)\s*\n\s*AND NEW\.payment_status/);
    expect(fix).toContain("NEW.status::text IN ('cancelled', 'declined')");
    expect(fix).toContain("COALESCE(NEW.lifecycle_status, '') = 'cancelled'");
    expect(fix).toContain("OLD.payment_status::text = 'deposit_paid' AND NEW.payment_status::text = 'fully_paid'");
    expect(fix).toContain("EXCEPTION WHEN OTHERS");
    expect(fix).toContain("v_kind || ':' || NEW.id::text || ':' || v_admin::text");
    expect(fix).toMatch(/REVOKE ALL ON FUNCTION public\.tg_booking_payment_push\(\) FROM PUBLIC, anon, authenticated;/);
    for (const field of ["full_name", "email", "phone", "total_amount", "balance_amount", "deposit_amount", "company", "reservation_number", "event_type_other"]) {
      expect(fix, field).not.toMatch(new RegExp(`NEW\\.${field}`));
    }
  });

  it("a 10-minute sweep wakes send-push when rows wait for a retry", () => {
    expect(migration).toContain("'ops-push-sweep-10min', '*/10 * * * *', 'SELECT public.sweep_push_outbox();'");
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.sweep_push_outbox\(\) TO service_role;/);
  });
});

describe("Android push (FCM)", () => {
  const androidMigration = read("supabase/migrations/20261224180000_ops_push_android.sql");

  it("signs an assertion Google can verify and names the push scope", async () => {
    const pair = await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    );
    const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
    const account = parseServiceAccount(
      JSON.stringify({
        project_id: "oev-ops",
        client_email: "push@oev-ops.iam.gserviceaccount.com",
        private_key: `-----BEGIN PRIVATE KEY-----\n${pkcs8.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`,
      }),
    );
    const [h, p, s] = (await createGoogleAssertion(account, 1_800_000_000)).split(".");
    expect(JSON.parse(b64url(p).toString())).toMatchObject({
      iss: "push@oev-ops.iam.gserviceaccount.com",
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      exp: 1_800_003_600,
    });
    const ok = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      pair.publicKey,
      b64url(s),
      new TextEncoder().encode(`${h}.${p}`),
    );
    expect(ok).toBe(true);
  });

  it("names the missing field and never quotes the secret", () => {
    expect(() => parseServiceAccount("{oops")).toThrow("not JSON");
    expect(() => parseServiceAccount(JSON.stringify({ project_id: "x", private_key: "SECRET" }))).toThrow(
      /^FCM_SERVICE_ACCOUNT lacks client_email$/,
    );
  });

  it("carries title, body and a safe in-app path only", () => {
    const { message } = buildFcmMessage({ token: "t", title: "T", body: "B", path: "/staff/bookings/abc" }) as {
      message: Record<string, unknown>;
    };
    expect(message.notification).toEqual({ title: "T", body: "B" });
    expect(message.data).toEqual({ path: "/staff/bookings/abc" });
    const unsafe = buildFcmMessage({ token: "t", title: "T", body: "B", path: "https://evil.example" }) as {
      message: Record<string, unknown>;
    };
    expect(unsafe.message.data).toBeUndefined();
  });

  it("retires only dead tokens, never every phone over a wrong secret", () => {
    const err = (errorCode: string, message = "") => ({ error: { message, details: [{ errorCode }] } });
    expect(classifyFcmResponse(200, null)).toEqual({ ok: true });
    expect(classifyFcmResponse(404, err("UNREGISTERED"))).toMatchObject({ deactivate: true });
    expect(classifyFcmResponse(403, err("SENDER_ID_MISMATCH"))).toMatchObject({ deactivate: false });
    expect(classifyFcmResponse(400, err("INVALID_ARGUMENT", "Invalid value"))).toMatchObject({ deactivate: false });
    expect(classifyFcmResponse(503, null)).toMatchObject({ ok: false, deactivate: false });
  });

  it("one phone fails: the row is retried, but never again on the phone that got it", () => {
    const down = { ok: false as const, deactivate: false, reason: "HTTP 503" };
    const dead = { ok: false as const, deactivate: true, reason: "UNREGISTERED" };
    const first = settleDelivery(["ios", "droid"], [], new Map([["ios", { ok: true as const }], ["droid", down]]));
    expect(first).toEqual({ status: "failed", ok: 1, deliveredIds: ["ios"], lastError: "HTTP 503" });
    const second = settleDelivery(["ios", "droid"], first.deliveredIds, new Map([["droid", { ok: true as const }]]));
    expect(second).toEqual({ status: "sent", ok: 2, deliveredIds: ["ios", "droid"], lastError: null });
    // A dead token is not worth a retry.
    expect(settleDelivery(["ios", "droid"], [], new Map([["ios", { ok: true as const }], ["droid", dead]])).status).toBe("partial");
    expect(settleDelivery(["ios"], ["ios"], new Map()).status).toBe("sent");
    expect(settleDelivery(["ios"], [], new Map([["ios", down]])).status).toBe("failed");
    expect(androidMigration).toContain("ADD COLUMN IF NOT EXISTS delivered_device_ids uuid[]");
    expect(sender).toContain("!delivered.includes(d.id)");
  });

  it("a repeated send replaces the notification", () => {
    const { message } = buildFcmMessage({ token: "t", title: "T", body: "B", path: null, tag: "row-1" }) as {
      message: { android: { notification: { tag?: string } } };
    };
    expect(message.android.notification.tag).toBe("row-1");
  });

  it("the registry accepts android and the sender reads both platforms", () => {
    expect(androidMigration).toContain("CHECK (platform IN ('ios', 'android'))");
    expect(sender).toContain('.in("platform", ["ios", "android"])');
  });
});
