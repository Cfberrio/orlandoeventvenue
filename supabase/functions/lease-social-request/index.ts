// Social request link for lease tenants (ClickUp 1dfqjx70rt4, Luis 2026-12-17).
//
// orlandoeventvenue.org/social/<token> calls this. Actions:
//   info   -> tenant name, earliest date allowed, their upcoming requests
//   check  -> would this date and time be accepted? (no write)
//   submit -> stores a pending request and holds the hours on the calendar,
//             then emails the venue so Luis can approve or decline it.
//
// Public on purpose (verify_jwt = false): the tenant has no login. The token is
// the credential; only its SHA-256 is stored. Every date and time rule and the
// conflict check run inside public.lease_social_request under an advisory lock.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { escapeHtml, sanitizeForSmtp } from "../_shared/email-layout.ts";
import { getFrontendUrl } from "../_shared/config.ts";
import { claimRateSlot, clientIp } from "../_shared/rate-limit.ts";
import { formatTime12, hashToken, parseSocialInput } from "../_shared/lease-social.ts";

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

const VENUE_INBOX = "orlandoeventvenue@gmail.com";

async function notifyVenue(details: {
  tenantId: string;
  tenantName: string;
  date: string;
  start: string;
  end: string;
  eventName: string;
  guests: number | null;
  contactName: string;
  contactPhone: string | null;
  notes: string | null;
}): Promise<void> {
  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!gmailUser || !gmailPassword) throw new Error("Email service not configured");

  const day = new Date(`${details.date}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  });
  const when = `${day}, ${formatTime12(details.start)} to ${formatTime12(details.end)}`;
  const adminUrl = `${getFrontendUrl()}/admin/leases/${details.tenantId}`;
  const rows: [string, string][] = [
    ["Tenant", details.tenantName],
    ["Event", details.eventName],
    ["When", when],
    ["Expected guests", details.guests ? String(details.guests) : "Not given"],
    ["Contact", details.contactName + (details.contactPhone ? ` (${details.contactPhone})` : "")],
    ["Notes", details.notes ?? "None"],
  ];
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#111">
<p><strong>New social request. The hours are held on the calendar as PENDING until you decide.</strong></p>
<table cellpadding="6" style="border-collapse:collapse">${rows
    .map(([k, v]) => `<tr><td style="color:#555">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`)
    .join("")}</table>
<p><a href="${escapeHtml(adminUrl)}">Approve or decline on the Leases page (Socials tab)</a></p>
<p style="color:#555">Nothing is sent to the tenant automatically. Tell them your answer in the group.</p></div>`;

  const client = new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: gmailUser, password: gmailPassword } },
  });
  try {
    await client.send({
      from: gmailUser,
      to: VENUE_INBOX,
      subject: `Social request: ${details.tenantName} on ${day}`,
      content: `New social request from ${details.tenantName}: ${details.eventName}, ${when}. Approve or decline: ${adminUrl}`,
      html: sanitizeForSmtp(html),
    });
  } finally {
    try {
      await client.close();
    } catch (e) {
      console.error("[lease-social-request] SMTP close failed:", e);
    }
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, state: "bad_request" }, 405);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, state: "bad_request" }, 400);
  }
  const input = parseSocialInput(body);
  if (!input) return json({ ok: false, state: "bad_request" }, 400);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const ip = clientIp(req);
  const limit = input.action === "submit"
    ? { bucket: "lease-social-submit", max: 6, windowSeconds: 3600 }
    : { bucket: "lease-social-read", max: 120, windowSeconds: 3600 };
  if (!(await claimRateSlot(supabase, ip, limit))) {
    return json({ ok: false, state: "busy" }, 429);
  }

  const { data, error } = await supabase.rpc("lease_social_request", {
    p_token_hash: await hashToken(input.token),
    p_action: input.action,
    p_date: input.date,
    p_start: input.start,
    p_end: input.end,
    p_event_name: input.eventName,
    p_guests: input.guests,
    p_contact_name: input.contactName,
    p_contact_phone: input.contactPhone,
    p_notes: input.notes,
  });
  if (error || !data) {
    console.error("[lease-social-request] rpc failed:", error);
    return json({ ok: false, state: "error" }, 500);
  }

  const result = data as Record<string, unknown>;
  if (input.action === "submit" && result.state === "submitted") {
    // The request is already stored and the hours held: a failed email is
    // logged, never turned into an error the tenant would retry.
    try {
      await notifyVenue({
        tenantId: String(result.tenant_id),
        tenantName: String(result.tenant_name),
        date: input.date!,
        start: input.start!,
        end: input.end!,
        eventName: input.eventName ?? "",
        guests: input.guests,
        contactName: input.contactName ?? "",
        contactPhone: input.contactPhone,
        notes: input.notes,
      });
    } catch (e) {
      console.error(`[lease-social-request] venue email failed for request ${result.request_id}:`, e);
    }
    return json({ ok: true, state: "submitted" });
  }
  return json(result);
});
