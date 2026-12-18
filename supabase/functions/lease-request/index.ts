// Lessee request link (ClickUp 1dfqjx70y2r + 1dfqjx70rt4, Luis 2026-12-18).
//
// orlandoeventvenue.org/requests/<token> (and the older /social/<token>) call
// this. One general link for every lessee; an older per-tenant link still works
// and is locked to its tenant. Actions:
//   info   -> lessees to pick from, today's date (and, on a per-tenant link,
//             that tenant's upcoming requests)
//   check  -> would this request be accepted? (no write). Also returns the
//             lessee's regular hours on those days and the short-notice flag.
//   submit -> stores a pending request (no calendar change), then emails the
//             venue so Luis can approve or decline it.
// Kinds: social, closed, change (different hours), extra (extra hours).
//
// Public on purpose (verify_jwt = false): lessees have no login. The token is
// the credential; only its SHA-256 is stored. Every rule runs inside
// public.lease_request under a per-tenant advisory lock.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { sanitizeForSmtp } from "../_shared/email-layout.ts";
import { getFrontendUrl } from "../_shared/config.ts";
import { claimRateSlot, clientIp } from "../_shared/rate-limit.ts";
import { buildVenueRequestEmail, hashToken, parseRequestInput, type VenueRequestDetails } from "../_shared/lease-request.ts";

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

async function notifyVenue(details: VenueRequestDetails): Promise<void> {
  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!gmailUser || !gmailPassword) throw new Error("Email service not configured");

  const email = buildVenueRequestEmail(details);
  const client = new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: gmailUser, password: gmailPassword } },
  });
  try {
    await client.send({
      from: gmailUser,
      to: VENUE_INBOX,
      subject: email.subject,
      content: email.text,
      html: sanitizeForSmtp(email.html),
    });
  } finally {
    try {
      await client.close();
    } catch (e) {
      console.error("[lease-request] SMTP close failed:", e);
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
  const parsed = parseRequestInput(body);
  if (!parsed) return json({ ok: false, state: "bad_request" }, 400);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const ip = clientIp(req);
  const limit = parsed.action === "submit"
    ? { bucket: "lease-request-submit", max: 10, windowSeconds: 3600 }
    : { bucket: "lease-request-read", max: 200, windowSeconds: 3600 };
  if (!(await claimRateSlot(supabase, ip, limit))) {
    return json({ ok: false, state: "busy" }, 429);
  }

  const { data, error } = await supabase.rpc("lease_request", {
    p_token_hash: await hashToken(parsed.token),
    p_action: parsed.action,
    p_tenant: parsed.tenantId,
    p_input: parsed.input,
  });
  if (error || !data) {
    console.error("[lease-request] rpc failed:", error);
    return json({ ok: false, state: "error" }, 500);
  }

  const result = data as Record<string, unknown>;
  if (parsed.action === "submit" && result.state === "submitted") {
    const i = parsed.input;
    // The request is already stored: a failed email is logged, never turned
    // into an error the lessee would retry (that would duplicate the request).
    try {
      await notifyVenue({
        tenantName: String(result.tenant_name),
        adminUrl: `${getFrontendUrl()}/admin/leases/${result.tenant_id}?tab=requests`,
        kind: i.kind!,
        date: i.date!,
        endDate: i.end_date,
        start: i.start,
        end: i.end,
        shortNotice: result.short_notice === true,
        regularHours: Array.isArray(result.regular_hours) ? (result.regular_hours as VenueRequestDetails["regularHours"]) : [],
        eventName: i.event_name,
        guests: i.guests,
        contactName: i.contact_name ?? "",
        contactPhone: i.contact_phone,
        notes: i.notes,
      });
    } catch (e) {
      console.error(`[lease-request] venue email failed for request ${result.request_id}:`, e);
    }
    return json({ ok: true, state: "submitted", kind: result.kind, short_notice: result.short_notice });
  }
  return json(result);
});
