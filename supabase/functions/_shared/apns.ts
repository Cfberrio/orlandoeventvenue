// APNs (Apple Push Notification service), the pure parts: provider JWT, the
// request for one device, the payload and what a response means. Copied from
// DR (supabase/functions/_shared/apns.ts, proven in the App Store) for the
// OEV Ops app, iOS only.
//
// No Deno globals here so vitest can test it. send-push supplies fetch, the
// clock and the secrets (APNS_KEY_P8 / APNS_KEY_ID / APNS_TEAM_ID), which
// nothing in this module logs.

export type ApnsEnvironment = "development" | "production";

/** The OEV Ops bundle id. Fixed on purpose: never read from a secret that could hold another app's id. */
export const OEV_APNS_TOPIC = "com.trellis.oev";
export const OEV_PUSH_APP_ID = "oev";

const HOSTS: Record<ApnsEnvironment, string> = {
  // Tokens from builds installed by Xcode.
  development: "https://api.sandbox.push.apple.com",
  // Tokens from TestFlight and App Store builds.
  production: "https://api.push.apple.com",
};

export function apnsHost(env: ApnsEnvironment): string {
  return HOSTS[env];
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlEncodeJson(value: unknown): string {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
}

/**
 * The .p8 file's body as PKCS#8 bytes. Accepts the file pasted as-is, with
 * real newlines or with literal "\n" (how multi-line secrets often get stored).
 */
export function p8ToPkcs8(p8: string): Uint8Array {
  const body = p8
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  if (!body) throw new Error("APNs key is empty");
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Provider authentication token (ES256 JWT). Apple accepts one for up to an
 * hour and rejects refreshing it more than every 20 minutes, so a caller makes
 * one per invocation and reuses it for every device in that run.
 */
export async function createApnsJwt(
  cfg: { keyP8: string; keyId: string; teamId: string },
  nowSeconds: number,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    p8ToPkcs8(cfg.keyP8).buffer as ArrayBuffer,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const signingInput = `${base64UrlEncodeJson({ alg: "ES256", kid: cfg.keyId })}.${base64UrlEncodeJson({
    iss: cfg.teamId,
    iat: nowSeconds,
  })}`;
  // WebCrypto ECDSA returns r||s (IEEE P1363), which is exactly JWS ES256.
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(signingInput)),
  );
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

/** Only in-app routes the app itself allows; anything else is dropped. */
export function safePushPath(path: unknown): string | null {
  if (typeof path !== "string") return null;
  return /^\/(admin|staff)(\/[A-Za-z0-9_-]+)*$/.test(path) ? path : null;
}

/** Title + one line, and the in-app route the tap opens. Nothing else rides along. */
export function buildPushPayload(args: { title: string; body: string; path: string | null }): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    aps: { alert: { title: args.title, body: args.body }, sound: "default" },
  };
  const path = safePushPath(args.path);
  if (path) payload.path = path;
  return payload;
}

export type ApnsRequest = { url: string; init: RequestInit };

export function buildApnsRequest(args: {
  token: string;
  environment: ApnsEnvironment;
  jwt: string;
  payload: Record<string, unknown>;
  nowSeconds: number;
}): ApnsRequest {
  return {
    url: `${apnsHost(args.environment)}/3/device/${args.token}`,
    init: {
      method: "POST",
      headers: {
        authorization: `bearer ${args.jwt}`,
        "apns-topic": OEV_APNS_TOPIC,
        "apns-push-type": "alert",
        "apns-priority": "10",
        // A notification older than a day is noise; Apple drops it.
        "apns-expiration": String(args.nowSeconds + 24 * 60 * 60),
        "content-type": "application/json",
      },
      body: JSON.stringify(args.payload),
    },
  };
}

export type ApnsOutcome = { ok: true } | { ok: false; deactivate: boolean; reason: string };

// "This token will never work again for this app/endpoint". BadDeviceToken
// includes a development token sent to production or vice versa; the registry
// stores each token's environment so that only happens for a genuinely bad one.
const DEAD_TOKEN_REASONS = new Set(["BadDeviceToken", "DeviceTokenNotForTopic", "Unregistered"]);

export function classifyApnsResponse(status: number, reason: string | null): ApnsOutcome {
  if (status === 200) return { ok: true };
  const r = reason ?? `HTTP ${status}`;
  if (status === 410 || DEAD_TOKEN_REASONS.has(r)) return { ok: false, deactivate: true, reason: r };
  // 403 (bad provider token/key), 429, 5xx and anything else are about us or
  // Apple, not the device: keep the token.
  return { ok: false, deactivate: false, reason: r };
}

/** No response at all (status 0), throttled, or Apple-side errors: worth one more try. */
export function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 429 || status >= 500;
}

/** Last characters only, for logs. A full token never goes to a log. */
export function tokenTail(token: string): string {
  return `…${token.slice(-6)}`;
}

export type DeliveryStatus = "sent" | "partial" | "failed" | "no_devices";

export function deliveryStatus(attempted: number, ok: number): DeliveryStatus {
  if (attempted === 0) return "no_devices";
  if (ok === attempted) return "sent";
  return ok === 0 ? "failed" : "partial";
}

/**
 * The row's result after one run. `delivered` = devices that already got this
 * push in an earlier run; `outcomes` = this run's sends, by device id. While a
 * live device is still missing it the row stays "failed", so it is retried,
 * and `deliveredIds` keeps the retry from repeating it on the others.
 */
export function settleDelivery(
  deviceIds: string[],
  delivered: string[],
  outcomes: Map<string, ApnsOutcome>,
): { status: DeliveryStatus; ok: number; deliveredIds: string[]; lastError: string | null } {
  const got = new Set(delivered);
  let waiting = false;
  let lastError: string | null = null;
  for (const [id, o] of outcomes) {
    if (o.ok) got.add(id);
    else {
      lastError = o.reason;
      if (!o.deactivate) waiting = true;
    }
  }
  const ok = deviceIds.filter((id) => got.has(id)).length;
  const status = waiting ? "failed" : deliveryStatus(deviceIds.length, ok);
  return { status, ok, deliveredIds: [...got], lastError: status === "sent" ? null : lastError };
}
