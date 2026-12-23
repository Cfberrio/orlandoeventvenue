// lessee-portal: the OEV Lessee Dashboard API (ClickUp 1dfqjx71c82, 2026-12-22).
//
// orlandoeventvenue.org/lessee calls this. Public at the gateway
// (verify_jwt = false): lessees have no Supabase account on purpose.
//   send_code   {email}          -> 6-digit code to a lessee contact's email.
//                                   Same answer whether or not the email has
//                                   access, so the endpoint never says who does.
//   verify_code {email, code}    -> {session}: a 30-day opaque token; only its
//                                   SHA-256 is stored.
//   dashboard | calendar | check | submit | withdraw | ask_cancel | logout {session, ...}
//                                -> public.lease_portal, locked to the
//                                   session's lessee. submit / withdraw /
//                                   ask_cancel email the venue inbox.
// Nothing a lessee does here changes a calendar: Luis approves on the Leases
// page (decide_lease_hours_request / decide_lease_social_request).
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { sanitizeForSmtp } from "../_shared/email-layout.ts";
import { getFrontendUrl } from "../_shared/config.ts";
import { claimRateSlot, clientIp } from "../_shared/rate-limit.ts";
import { buildVenueRequestEmail, type VenueRequestDetails } from "../_shared/lease-request.ts";
import {
  buildLesseeCodeEmail,
  buildVenueChangeEmail,
  newLesseeCode,
  newSessionToken,
  parsePortalBody,
  sha256Hex,
  type PortalRequestRow,
} from "../_shared/lessee-portal.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const VENUE_INBOX = "orlandoeventvenue@gmail.com";
const SOURCE = "OEV Lessee Dashboard";

const LIMITS = {
  codeIp: { bucket: "lessee-code-ip", max: 10, windowSeconds: 15 * 60 },
  codeEmail: { bucket: "lessee-code-email", max: 5, windowSeconds: 15 * 60 },
  verifyIp: { bucket: "lessee-verify-ip", max: 20, windowSeconds: 15 * 60 },
  // Per email, so many IPs cannot pool their guesses on one lessee.
  verifyEmail: { bucket: "lessee-verify-email", max: 10, windowSeconds: 3600 },
  write: { bucket: "lessee-portal-write", max: 30, windowSeconds: 3600 },
  read: { bucket: "lessee-portal-read", max: 400, windowSeconds: 3600 },
};

async function sendMail(to: string, m: { subject: string; text: string; html: string }, fromName?: string): Promise<void> {
  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!gmailUser || !gmailPassword) throw new Error("Email service not configured");
  const client = new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: gmailUser, password: gmailPassword } },
  });
  try {
    await client.send({
      from: fromName ? `${fromName} <${gmailUser}>` : gmailUser,
      to,
      subject: m.subject,
      content: m.text,
      html: sanitizeForSmtp(m.html),
    });
  } finally {
    try {
      await client.close();
    } catch (e) {
      console.error("[lessee-portal] SMTP close failed:", e);
    }
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, state: "bad_request" }, 405);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json({ ok: false, state: "bad_request" }, 400);
  }
  const body = parsePortalBody(raw);
  if (!body) return json({ ok: false, state: "bad_request" }, 400);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const ip = clientIp(req);

  // ------------------------------------------------------------- send_code
  if (body.action === "send_code") {
    if (!(await claimRateSlot(supabase, ip, LIMITS.codeIp))) return json({ ok: false, state: "busy" }, 429);
    if (!(await claimRateSlot(supabase, body.email.slice(0, 64), LIMITS.codeEmail))) {
      return json({ ok: false, state: "busy" }, 429);
    }
    const code = newLesseeCode();
    const { data, error } = await supabase.rpc("lease_portal_issue_code", { p_email: body.email, p_code: code });
    if (error) {
      console.error("[lessee-portal] issue_code failed:", error);
      return json({ ok: false, state: "error" }, 500);
    }
    const who = data as { ok: boolean; email?: string; name?: string; tenant_name?: string };
    if (!who?.ok || !who.email) {
      console.log("[lessee-portal] code asked for an email with no lessee access");
      return json({ ok: true, state: "code_sent" });
    }
    // Same answer and about the same time as an unknown email: the mail goes
    // out after the response, and an SMTP failure is only logged.
    const work = sendMail(
      who.email,
      buildLesseeCodeEmail({ name: who.name ?? null, tenantName: who.tenant_name ?? "", code }),
      "Orlando Event Venue",
    ).catch((e) => console.error("[lessee-portal] code email failed:", e));
    if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(work);
    else await work;
    return json({ ok: true, state: "code_sent" });
  }

  // ----------------------------------------------------------- verify_code
  if (body.action === "verify_code") {
    if (!(await claimRateSlot(supabase, ip, LIMITS.verifyIp))) return json({ ok: false, state: "busy" }, 429);
    if (!(await claimRateSlot(supabase, body.email.slice(0, 64), LIMITS.verifyEmail))) {
      return json({ ok: false, state: "busy" }, 429);
    }
    const session = newSessionToken();
    const { data, error } = await supabase.rpc("lease_portal_verify", {
      p_email: body.email,
      p_code: body.code,
      p_session_hash: await sha256Hex(session),
    });
    if (error) {
      console.error("[lessee-portal] verify failed:", error);
      return json({ ok: false, state: "error" }, 500);
    }
    const r = data as { ok: boolean; state: string };
    return r?.ok ? json({ ok: true, state: "signed_in", session }) : json({ ok: false, state: "wrong_code" });
  }

  // ------------------------------------------------------ session actions
  const writes = body.action === "submit" || body.action === "withdraw" || body.action === "ask_cancel";
  if (!(await claimRateSlot(supabase, ip, writes ? LIMITS.write : LIMITS.read))) {
    return json({ ok: false, state: "busy" }, 429);
  }
  const { data, error } = await supabase.rpc("lease_portal", {
    p_session_hash: await sha256Hex(body.session),
    p_action: body.action,
    p_input: body.input,
  });
  if (error || !data) {
    console.error(`[lessee-portal] ${body.action} failed:`, error);
    return json({ ok: false, state: "error" }, 500);
  }
  const result = data as Record<string, unknown>;
  const adminUrl = `${getFrontendUrl()}/admin/leases/${result.tenant_id}?tab=requests`;

  // The change is already stored: a failed email is logged, never returned as
  // an error the lessee would retry.
  if (body.action === "submit" && result.state === "submitted") {
    const i = body.input as Record<string, string | number | null>;
    try {
      const details: VenueRequestDetails = {
        tenantName: String(result.tenant_name),
        adminUrl,
        kind: result.kind as VenueRequestDetails["kind"],
        date: String(i.date),
        endDate: (i.end_date as string | null) ?? null,
        start: (i.start as string | null) ?? null,
        end: (i.end as string | null) ?? null,
        shortNotice: result.short_notice === true,
        regularHours: Array.isArray(result.regular_hours) ? (result.regular_hours as VenueRequestDetails["regularHours"]) : [],
        eventName: (i.event_name as string | null) ?? null,
        guests: (i.guests as number | null) ?? null,
        contactName: String(result.contact_name ?? ""),
        contactPhone: (result.contact_phone as string | null) ?? null,
        notes: (i.notes as string | null) ?? null,
        source: SOURCE,
        replacesPending: !!result.replaces,
      };
      await sendMail(VENUE_INBOX, buildVenueRequestEmail(details));
    } catch (e) {
      console.error(`[lessee-portal] venue email failed for request ${result.request_id}:`, e);
    }
    return json({ ok: true, state: "submitted", kind: result.kind, short_notice: result.short_notice });
  }

  if ((body.action === "withdraw" || body.action === "ask_cancel") && result.ok === true) {
    try {
      await sendMail(
        VENUE_INBOX,
        buildVenueChangeEmail({
          action: result.state === "withdrawn" ? "withdrawn" : "cancel_requested",
          tenantName: String(result.tenant_name),
          contactName: String(result.contact_name ?? ""),
          adminUrl,
          request: result.request as PortalRequestRow,
          note: (result.note as string | null) ?? null,
        }),
      );
    } catch (e) {
      console.error(`[lessee-portal] venue email failed for ${body.action}:`, e);
    }
    return json({ ok: true, state: result.state });
  }

  return json(result);
});
