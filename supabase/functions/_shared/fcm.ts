// FCM (Firebase Cloud Messaging, HTTP v1) — the pure parts for Android push:
// the service-account assertion, the OAuth token request, the request for one
// device, and what a response means. The Android twin of apns.ts, copied from
// DR (proven in Google Play).
//
// No Deno globals here so vitest can test it. The edge function
// (send-push) supplies fetch, the clock and the secret.
//
// Secret: FCM_SERVICE_ACCOUNT = the service-account JSON downloaded from
// Firebase (Project settings → Service accounts → Generate new private key).
// Only the edge function's environment holds it. Nothing here logs it.

import { type ApnsOutcome, base64UrlEncode, base64UrlEncodeJson, safePushPath } from "./apns.ts";

export type PushOutcome = ApnsOutcome;

export type ServiceAccount = {
  projectId: string;
  clientEmail: string;
  privateKey: string;
};

/** Android notification channel created by the app (MainActivity.java). */
export const FCM_CHANNEL_ID = "bookings";

const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

/**
 * Reads the service-account JSON as Firebase hands it out. Throws a message
 * that names the missing field, never one that quotes the key.
 */
export function parseServiceAccount(raw: string): ServiceAccount {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error("FCM_SERVICE_ACCOUNT is not JSON");
  }
  const projectId = json.project_id;
  const clientEmail = json.client_email;
  const privateKey = json.private_key;
  const missing = [
    typeof projectId !== "string" || !projectId ? "project_id" : null,
    typeof clientEmail !== "string" || !clientEmail ? "client_email" : null,
    typeof privateKey !== "string" || !privateKey ? "private_key" : null,
  ].filter(Boolean);
  if (missing.length) throw new Error(`FCM_SERVICE_ACCOUNT lacks ${missing.join(", ")}`);
  return {
    projectId: projectId as string,
    clientEmail: clientEmail as string,
    privateKey: privateKey as string,
  };
}

/** The PEM private key as PKCS#8 bytes; tolerates literal "\n" from secret stores. */
export function pemToPkcs8(pem: string): Uint8Array {
  const body = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  if (!body) throw new Error("FCM private key is empty");
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * The signed JWT (RS256) that Google's token endpoint exchanges for an access
 * token. Valid one hour; the function makes one per invocation.
 */
export async function createGoogleAssertion(
  sa: ServiceAccount,
  nowSeconds: number,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8(sa.privateKey).buffer as ArrayBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signingInput = `${base64UrlEncodeJson({ alg: "RS256", typ: "JWT" })}.${base64UrlEncodeJson({
    iss: sa.clientEmail,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  })}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signingInput)),
  );
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

export function buildTokenRequest(assertion: string): { url: string; init: RequestInit } {
  return {
    url: TOKEN_URL,
    init: {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }).toString(),
    },
  };
}

/**
 * Title, one line and the in-app route the tap opens, as in the iOS payload
 * (apns.ts buildPushPayload). FCM data values must be strings; the app reads
 * `data.path` (push.ts tappedPath).
 */
export function buildFcmMessage(args: {
  token: string;
  title: string;
  body: string;
  path: string | null;
  /** The outbox row: a repeated send replaces the notification instead of adding one. */
  tag?: string;
}): Record<string, unknown> {
  const path = safePushPath(args.path);
  return {
    message: {
      token: args.token,
      notification: { title: args.title, body: args.body },
      ...(path ? { data: { path } } : {}),
      android: {
        priority: "HIGH",
        // A notification older than a day is noise (same as APNs).
        ttl: "86400s",
        notification: {
          channel_id: FCM_CHANNEL_ID,
          sound: "default",
          ...(args.tag ? { tag: args.tag } : {}),
        },
      },
    },
  };
}

export function buildFcmRequest(args: {
  projectId: string;
  accessToken: string;
  message: Record<string, unknown>;
}): { url: string; init: RequestInit } {
  return {
    url: `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(args.projectId)}/messages:send`,
    init: {
      method: "POST",
      headers: {
        authorization: `Bearer ${args.accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(args.message),
    },
  };
}

type FcmErrorBody = {
  error?: {
    status?: string;
    message?: string;
    details?: Array<{ "@type"?: string; errorCode?: string }>;
  };
};

/** FCM's own error code when present (UNREGISTERED…), else the Google status. */
export function fcmErrorCode(body: unknown): string | null {
  const err = (body as FcmErrorBody | null)?.error;
  if (!err) return null;
  const detail = err.details?.find((d) => typeof d.errorCode === "string");
  return detail?.errorCode ?? err.status ?? null;
}

/**
 * Dead token = stop sending to it: the app was uninstalled or the token
 * rotated (UNREGISTERED), or FCM says the token itself is malformed. Any other
 * INVALID_ARGUMENT is about our payload and must not retire every device.
 *
 * SENDER_ID_MISMATCH is NOT a dead token here: the app has one Firebase
 * project, so it means FCM_SERVICE_ACCOUNT belongs to another project, and
 * every valid device would answer the same. Retiring them would leave push off
 * after the secret is fixed, until each phone re-registered.
 */
export function classifyFcmResponse(status: number, body: unknown): PushOutcome {
  if (status === 200) return { ok: true };
  const code = fcmErrorCode(body);
  const reason = code ?? `HTTP ${status}`;
  if (code === "UNREGISTERED") return { ok: false, deactivate: true, reason };
  if (code === "SENDER_ID_MISMATCH") {
    return {
      ok: false,
      deactivate: false,
      reason: "SENDER_ID_MISMATCH: FCM_SERVICE_ACCOUNT is for another Firebase project",
    };
  }
  const message = (body as FcmErrorBody | null)?.error?.message ?? "";
  if (code === "INVALID_ARGUMENT" && /registration token/i.test(message)) {
    return { ok: false, deactivate: true, reason: "INVALID_REGISTRATION_TOKEN" };
  }
  return { ok: false, deactivate: false, reason };
}
