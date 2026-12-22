// Tells a lessee that Luis approved, declined or cancelled their holiday /
// special hours request (ClickUp 1dfqjx70y2r, Luis 2026-12-18). The Requests
// tab calls it right after decide_lease_hours_request succeeds. English and
// Spanish in one email.
//
// Admin only (JWT required at the gateway, admin role checked here). Sent once
// per decision: decision_email_sent_at is claimed atomically before sending and
// released if the send fails, so a retry can try again. A new decision
// (approved -> cancelled) clears the column in the database. force: true is the
// admin's "Send email again" (the lessee lost it, or a crash left the claim set
// without a send); it sends even when the column is already set.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { authorizeAdminOrService, supabaseAdminAuthDeps } from "../_shared/admin-auth.ts";
import { sanitizeForSmtp } from "../_shared/email-layout.ts";
import { buildHoursDecisionEmail, type HoursDecision, type HoursRow } from "../_shared/lease-request.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECISIONS: HoursDecision[] = ["approved", "declined", "cancelled"];

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);

  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey);

  const auth = await authorizeAdminOrService(req.headers.get("Authorization"), serviceKey, supabaseAdminAuthDeps(supabase));
  if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

  let requestId = "";
  let force = false;
  try {
    const b = await req.json();
    requestId = String(b?.request_id ?? "");
    force = b?.force === true;
  } catch {
    // fall through
  }
  if (!UUID.test(requestId)) return json({ ok: false, error: "request_id is required" }, 400);

  // Claim the send. Only a decided request that has not been emailed yet.
  const claimedAt = new Date().toISOString();
  let previousSentAt: string | null = null;
  let claimQuery = supabase
    .from("lease_hours_requests")
    .update({ decision_email_sent_at: claimedAt })
    .eq("id", requestId)
    .in("status", DECISIONS)
    // A request the lessee withdrew on the dashboard gets no "cancelled" email.
    .is("withdrawn_at", null);
  if (force) {
    const { data: current, error: readError } = await supabase
      .from("lease_hours_requests")
      .select("decision_email_sent_at")
      .eq("id", requestId)
      .maybeSingle();
    if (readError) {
      console.error("[lease-hours-decision-email] read failed:", readError);
      return json({ ok: false, error: "Could not read the request" }, 500);
    }
    previousSentAt = current?.decision_email_sent_at ?? null;
    // Still a compare-and-set: two clicks at once cannot both send.
    claimQuery = previousSentAt
      ? claimQuery.eq("decision_email_sent_at", previousSentAt)
      : claimQuery.is("decision_email_sent_at", null);
  } else {
    claimQuery = claimQuery.is("decision_email_sent_at", null);
  }
  const { data: claimed, error: claimError } = await claimQuery
    .select("id, tenant_id, status, kind, start_date, end_date, start_time, end_time, ends_next_day, reason, decision_note")
    .maybeSingle();
  if (claimError) {
    console.error("[lease-hours-decision-email] claim failed:", claimError);
    return json({ ok: false, error: "Could not read the request" }, 500);
  }
  if (!claimed) return json({ ok: true, skipped: true, reason: "not_decided_or_already_sent" });

  const release = async () => {
    const { error } = await supabase
      .from("lease_hours_requests")
      .update({ decision_email_sent_at: previousSentAt })
      .eq("id", requestId)
      // Only our own claim: a newer decision may have been claimed meanwhile.
      .eq("decision_email_sent_at", claimedAt);
    if (error) console.error(`[lease-hours-decision-email] release failed for ${requestId}:`, error);
  };

  const { data: contacts, error: contactsError } = await supabase
    .from("lease_contacts")
    .select("name, email")
    .eq("tenant_id", claimed.tenant_id)
    .not("email", "is", null);
  if (contactsError) {
    console.error("[lease-hours-decision-email] contacts failed:", contactsError);
    await release();
    return json({ ok: false, error: "Could not read the lessee contacts" }, 500);
  }
  const recipients = (contacts ?? []).filter((c) => c.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email));
  if (recipients.length === 0) {
    await release();
    return json({ ok: false, error: "The lessee has no contact email on the Leases page" }, 422);
  }

  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!gmailUser || !gmailPassword) {
    await release();
    return json({ ok: false, error: "Email service not configured" }, 500);
  }

  const email = buildHoursDecisionEmail(
    claimed.status as HoursDecision,
    claimed as unknown as HoursRow,
    recipients.map((c) => c.name),
  );
  const client = new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: gmailUser, password: gmailPassword } },
  });
  try {
    await client.send({
      from: `"Orlando Event Venue" <${gmailUser}>`,
      to: recipients.map((c) => c.email as string),
      subject: email.subject,
      content: email.text,
      html: sanitizeForSmtp(email.html),
    });
  } catch (e) {
    console.error(`[lease-hours-decision-email] send failed for ${requestId}:`, e);
    await release();
    return json({ ok: false, error: "The email could not be sent" }, 502);
  } finally {
    try {
      await client.close();
    } catch (e) {
      console.error("[lease-hours-decision-email] SMTP close failed:", e);
    }
  }

  return json({ ok: true, sent_to: recipients.length, status: claimed.status });
});
