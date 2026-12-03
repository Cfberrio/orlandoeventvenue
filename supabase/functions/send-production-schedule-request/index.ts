// Production Schedule request email.
//
//   { "mode": "sweep" }                 pg_cron (hourly). Sends to every fully
//                                        paid production booking whose event is
//                                        within 7 days, once per booking.
//   { "booking_id": "...", "manual": true }   admin "Resend" button. Sends now,
//                                        any number of times.
//
// Callers: pg_cron (internal secret), service role, or a signed-in admin.
// One automatic send per booking: the guest_message_sends row
// (booking_id, 'production_schedule_request') is claimed before sending and
// released if the send fails. A manual send also writes the marker so the
// sweep does not send again afterwards.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { withBuild } from "../_shared/build-info.ts";
import { authorizeInternalCaller, callerRefusal } from "../_shared/caller-auth.ts";
import { sanitizeForSmtp } from "../_shared/email-layout.ts";
import {
  buildProductionRequestEmail,
  orlandoDate,
  PRODUCTION_REQUEST_DAYS_BEFORE,
  PRODUCTION_REQUEST_KIND,
  productionRequestSkipReason,
  productionScheduleUrl,
} from "../_shared/production-schedule.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-sync-secret",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// deno-lint-ignore no-explicit-any
type Client = any;

const BOOKING_COLUMNS =
  "id, reservation_number, full_name, email, event_date, start_time, end_time, package, payment_status, status, lifecycle_status";

interface SendResult {
  booking_id: string;
  status: "sent" | "skipped" | "failed";
  reason?: string;
}

async function logEvent(supabase: Client, bookingId: string, eventType: string, metadata: Record<string, unknown>) {
  const { error } = await supabase
    .from("booking_events")
    .insert({ booking_id: bookingId, event_type: eventType, channel: eventType.endsWith("_sent") ? "email" : "system", metadata });
  if (error) console.error(`booking_events insert failed (${eventType}):`, error);
}

async function processBooking(
  supabase: Client,
  // deno-lint-ignore no-explicit-any
  booking: any,
  mode: "auto" | "manual",
  actor: string,
): Promise<SendResult> {
  const bookingId = booking.id as string;

  // bookings.package, or a production package bought later by add-on invoice.
  const { data: pkg, error: pkgError } = await supabase.rpc("_booking_production_package", {
    p_booking_id: bookingId,
  });
  if (pkgError) throw new Error(`Could not resolve the production package: ${pkgError.message}`);
  const productionPackage = (pkg as { package?: string } | null)?.package ?? "none";
  // Checked first: no schedule row is created for bookings without production.
  if (productionPackage === "none") {
    if (mode === "manual") {
      await logEvent(supabase, bookingId, "production_schedule_request_skipped", { reason: "no_production_package", actor });
    }
    return { booking_id: bookingId, status: "skipped", reason: "no_production_package" };
  }

  const { data: addons, error: addonError } = await supabase
    .from("booking_addon_invoices")
    .select("id")
    .eq("booking_id", bookingId)
    .eq("payment_status", "pending")
    .is("voided_at", null)
    .limit(1);
  if (addonError) throw new Error(`Could not check add-on invoices: ${addonError.message}`);

  const { error: ensureError } = await supabase
    .from("production_schedules")
    .upsert({ booking_id: bookingId }, { onConflict: "booking_id", ignoreDuplicates: true });
  if (ensureError) throw new Error(`Could not create the schedule row: ${ensureError.message}`);

  const { data: schedule, error: scheduleError } = await supabase
    .from("production_schedules")
    .select("access_token, status, request_send_count")
    .eq("booking_id", bookingId)
    .single();
  if (scheduleError || !schedule) throw new Error(`Could not read the schedule row: ${scheduleError?.message}`);

  const { data: deadline, error: deadlineError } = await supabase.rpc("_production_edit_deadline", {
    p_booking_id: bookingId,
  });
  if (deadlineError) throw new Error(`Could not compute the edit deadline: ${deadlineError.message}`);


  const skip = productionRequestSkipReason({
    mode,
    status: booking.status,
    lifecycle_status: booking.lifecycle_status,
    package: productionPackage,
    payment_status: booking.payment_status,
    email: booking.email,
    event_date: booking.event_date,
    addonInvoicePending: (addons ?? []).length > 0,
    scheduleStatus: schedule.status,
    editDeadline: deadline as string | null,
    now: new Date(),
  });
  if (skip) {
    // The sweep sees most bookings every hour: only log manual skips.
    if (mode === "manual") {
      await logEvent(supabase, bookingId, "production_schedule_request_skipped", { reason: skip, actor });
    }
    return { booking_id: bookingId, status: "skipped", reason: skip };
  }

  // Claim (auto) or mark (manual).
  let releaseClaim: (() => Promise<void>) | null = null;
  if (mode === "auto") {
    const { error: claimError } = await supabase
      .from("guest_message_sends")
      .insert({ booking_id: bookingId, kind: PRODUCTION_REQUEST_KIND, metadata: { recipient: booking.email, mode } });
    if (claimError) {
      if ((claimError as { code?: string }).code === "23505") {
        return { booking_id: bookingId, status: "skipped", reason: "already_sent" };
      }
      throw new Error(`Could not claim the send: ${claimError.message}`);
    }
    releaseClaim = async () => {
      const { error } = await supabase
        .from("guest_message_sends")
        .delete()
        .eq("booking_id", bookingId)
        .eq("kind", PRODUCTION_REQUEST_KIND);
      if (error) console.error("Could not release the production request claim:", error);
    };
  }

  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!gmailUser || !gmailPassword) {
    if (releaseClaim) await releaseClaim();
    throw new Error("Email service not configured");
  }

  const { subject, html } = buildProductionRequestEmail({
    fullName: booking.full_name,
    reservationNumber: booking.reservation_number,
    eventDate: booking.event_date,
    startTime: booking.start_time,
    endTime: booking.end_time,
    packageName: productionPackage,
    url: productionScheduleUrl(schedule.access_token),
    editDeadline: deadline as string,
  });

  const client = new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: gmailUser, password: gmailPassword } },
  });
  // Only a failed send releases the claim. A failure closing the connection
  // after a delivered send must not lead to a second email.
  try {
    await client.send({
      from: gmailUser,
      to: booking.email,
      subject,
      content: "Please view this email in an HTML-compatible email client.",
      html: sanitizeForSmtp(html),
    });
  } catch (sendError) {
    // Release first: a hung close() must not keep the claim forever.
    if (releaseClaim) await releaseClaim();
    try {
      await client.close();
    } catch (_e) {
      // ignore
    }
    const message = sendError instanceof Error ? sendError.message : String(sendError);
    await logEvent(supabase, bookingId, "production_schedule_request_failed", { error: message, mode, actor });
    return { booking_id: bookingId, status: "failed", reason: message };
  }
  try {
    await client.close();
  } catch (closeError) {
    console.error("SMTP close failed after a delivered send:", closeError);
  }

  // Bookkeeping after the email is out. A failure here must not resend, so it
  // is logged, not thrown.
  if (mode === "manual") {
    const { error: markError } = await supabase
      .from("guest_message_sends")
      .upsert(
        { booking_id: bookingId, kind: PRODUCTION_REQUEST_KIND, sent_at: new Date().toISOString(), metadata: { recipient: booking.email, mode, actor } },
        { onConflict: "booking_id,kind" },
      );
    if (markError) console.error("Could not write the production request marker:", markError);
  }
  const { error: countError } = await supabase
    .from("production_schedules")
    .update({
      request_last_sent_at: new Date().toISOString(),
      request_send_count: (schedule.request_send_count ?? 0) + 1,
    })
    .eq("booking_id", bookingId);
  if (countError) console.error("Could not update the request counters:", countError);

  await logEvent(supabase, bookingId, "production_schedule_request_sent", {
    recipient: booking.email,
    reservation_number: booking.reservation_number,
    mode,
    actor,
  });
  return { booking_id: bookingId, status: "sent" };
}

serve(withBuild(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const auth = await authorizeInternalCaller(req, supabase, { allowAdmin: true });
  if (!auth.ok) return callerRefusal(auth, corsHeaders);
  const actor = auth.via === "admin" ? `admin:${auth.userId}` : auth.via;

  let body: { mode?: string; booking_id?: string; manual?: boolean } = {};
  try {
    body = await req.json();
  } catch (_e) {
    body = {};
  }

  try {
    if (body.booking_id) {
      const { data: booking, error } = await supabase
        .from("bookings")
        .select(BOOKING_COLUMNS)
        .eq("id", body.booking_id)
        .maybeSingle();
      if (error) throw new Error(`Could not read the booking: ${error.message}`);
      if (!booking) return json({ ok: false, error: "Booking not found" }, 404);
      const result = await processBooking(supabase, booking, body.manual ? "manual" : "auto", actor);
      return json({ ok: result.status !== "failed", ...result }, result.status === "failed" ? 502 : 200);
    }

    if (body.mode !== "sweep") return json({ ok: false, error: "booking_id or mode=sweep required" }, 400);

    const now = new Date();
    const today = orlandoDate(now);
    const until = orlandoDate(new Date(now.getTime() + PRODUCTION_REQUEST_DAYS_BEFORE * 86_400_000));
    const { data: candidates, error } = await supabase
      .from("bookings")
      .select(BOOKING_COLUMNS)
      // Package is checked per booking: it can come from an add-on invoice.
      .eq("payment_status", "fully_paid")
      .not("status", "in", "(cancelled,declined)")
      .gte("event_date", today)
      .lte("event_date", until);
    if (error) throw new Error(`Could not list bookings: ${error.message}`);

    const results: SendResult[] = [];
    for (const booking of candidates ?? []) {
      try {
        results.push(await processBooking(supabase, booking, "auto", actor));
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        console.error(`production request failed for ${booking.id}:`, message);
        results.push({ booking_id: booking.id, status: "failed", reason: message });
      }
    }
    const sent = results.filter((r) => r.status === "sent").length;
    const failed = results.filter((r) => r.status === "failed").length;
    console.log(`production sweep: ${candidates?.length ?? 0} candidates, ${sent} sent, ${failed} failed`);
    return json({ ok: failed === 0, candidates: candidates?.length ?? 0, sent, failed, results });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("send-production-schedule-request error:", message);
    return json({ ok: false, error: message }, 500);
  }
}));
