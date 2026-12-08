import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { getFrontendUrl } from "../_shared/config.ts";
import { LEAD_SILENCE_THRESHOLD_DAYS, leadSilenceDays } from "../_shared/lead-silence.ts";
import { authorizeInternalCaller, callerRefusal } from "../_shared/caller-auth.ts";
import { allowedHostReportJobs, policyAllows } from "../_shared/guest-timeline.ts";
import { BROWSER_ERROR_RETENTION_DAYS, browserErrorIssue } from "../_shared/browser-errors.ts";

/**
 * What the HTTP response may carry (X2-07): counts and reservation numbers
 * only. Guest names and emails stay in the office email, never in a response
 * body that any caller could read.
 */
function publicIssueSummary(issue: {
  type: string;
  severity: string;
  count: number;
  bookings?: Array<{ reservation_number?: string | null }>;
  failed_jobs?: Array<{ reservation_number?: string | null }>;
}): { type: string; severity: string; count: number; reservation_numbers: string[] } {
  const numbers = new Set<string>();
  for (const b of issue.bookings ?? []) if (b?.reservation_number) numbers.add(String(b.reservation_number));
  for (const j of issue.failed_jobs ?? []) if (j?.reservation_number) numbers.add(String(j.reservation_number));
  return { type: issue.type, severity: issue.severity, count: issue.count, reservation_numbers: [...numbers] };
}

/** Orlando calendar date (YYYY-MM-DD): the office gets at most one alert email per day. */
function orlandoDate(d = new Date()): string {
  return d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface BookingDetail {
  reservation_number: string;
  event_date: string;
  guest_name?: string;
  guest_email?: string;
  payment_status?: string;
  waiting_since?: string;
}

interface FailedJobDetail {
  reservation_number: string;
  event_date: string;
  guest_name?: string;
  guest_email?: string;
  job_type: string;
  error_message: string;
  failed_at: string;
  attempts: number;
  function_name?: string;
}

interface ErrorGroup {
  function_name: string;
  error_pattern: string;
  count: number;
  bookings: FailedJobDetail[];
}

interface HealthIssue {
  type: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  count: number;
  description: string;
  bookings?: BookingDetail[];
  failed_jobs?: FailedJobDetail[];
  error_groups?: ErrorGroup[];
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    console.log("=== daily-health-check v2 ===");
    console.log("Starting comprehensive system health check...");

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Only the pg_cron job (internal secret), another edge function (service
    // role) or a signed-in admin may run the check: it reads guest data and
    // emails the office (X2-07).
    const caller = await authorizeInternalCaller(req, supabase);
    if (!caller.ok) return callerRefusal(caller, corsHeaders);

    const issues: HealthIssue[] = [];
    const twentyFourHoursAgo = new Date(Date.now() - 86400000).toISOString();
    const oneHourAgo = new Date(Date.now() - 3600000).toISOString();

    // =====================================================
    // 1. CRITICAL: overdue jobs (more than 1 hour late)
    // =====================================================
    const { data: overdueJobs, error: overdueError } = await supabase
      .from("scheduled_jobs")
      .select(`
        id, job_type, run_at, attempts, last_error,
        bookings!inner(id, reservation_number, event_date, full_name, email)
      `)
      .eq("status", "pending")
      .lt("run_at", oneHourAgo)
      .limit(20);

    if (overdueError) {
      console.error("Error fetching overdue jobs:", overdueError);
    }

    if (overdueJobs && overdueJobs.length > 0) {
      console.log(`[CRITICAL] Found ${overdueJobs.length} overdue jobs`);
      
      const failedDetails: FailedJobDetail[] = overdueJobs.map(job => {
        const booking = job.bookings as any;
        return {
          reservation_number: booking?.reservation_number || "Unknown",
          event_date: booking?.event_date || "Unknown",
          guest_name: booking?.full_name,
          guest_email: booking?.email,
          job_type: job.job_type,
          error_message: job.last_error || "Job overdue - processor may not be running",
          failed_at: job.run_at,
          attempts: job.attempts,
          function_name: extractFunctionName(job.job_type),
        };
      });

      issues.push({
        type: "jobs_overdue",
        severity: "CRITICAL",
        count: overdueJobs.length,
        description: `${overdueJobs.length} jobs are overdue by more than 1 hour. The cron processor may not be running!`,
        failed_jobs: failedDetails,
        error_groups: groupByFunction(failedDetails),
      });
    }

    // =====================================================
    // 2. CRITICAL: Jobs fallidos con 3+ intentos
    // =====================================================
    const { data: failedJobs, error: failedError } = await supabase
      .from("scheduled_jobs")
      .select(`
        id, job_type, run_at, attempts, last_error, updated_at,
        bookings!inner(id, reservation_number, event_date, full_name, email)
      `)
      .eq("status", "failed")
      .gte("attempts", 3)
      .gt("updated_at", twentyFourHoursAgo)
      .order("updated_at", { ascending: false })
      .limit(50);

    if (failedError) {
      console.error("Error fetching failed jobs:", failedError);
    }

    if (failedJobs && failedJobs.length > 0) {
      console.log(`[CRITICAL] Found ${failedJobs.length} failed jobs (3+ attempts)`);
      
      const failedDetails: FailedJobDetail[] = failedJobs.map(job => {
        const booking = job.bookings as any;
        return {
          reservation_number: booking?.reservation_number || "Unknown",
          event_date: booking?.event_date || "Unknown",
          guest_name: booking?.full_name,
          guest_email: booking?.email,
          job_type: job.job_type,
          error_message: job.last_error || "Unknown error",
          failed_at: job.updated_at,
          attempts: job.attempts,
          function_name: extractFunctionName(job.job_type),
        };
      });

      const errorGroups = groupByFunction(failedDetails);

      issues.push({
        type: "jobs_failed_max_attempts",
        severity: "CRITICAL",
        count: failedJobs.length,
        description: `${failedJobs.length} jobs have failed after 3 attempts and require IMMEDIATE attention.`,
        failed_jobs: failedDetails,
        error_groups: errorGroups,
      });
    }

    // =====================================================
    // 3. HIGH: Bookings sin balance payment jobs
    // =====================================================
    const { data: bookingsNoBalanceRaw } = await supabase
      .from("bookings")
      .select("id, reservation_number, event_date, full_name, email, booking_policies(requires_payment, send_balance_emails)")
      .eq("payment_status", "deposit_paid")
      .neq("status", "cancelled")
      .eq("lifecycle_status", "pre_event_ready")
      .is("balance_payment_url", null)
      .order("event_date", { ascending: true })
      .limit(100);
    // A policy that does not collect the balance automatically
    // (WEBSITE_MANUAL_BALANCE*: the admin invoices it) has no balance jobs by design.
    // deno-lint-ignore no-explicit-any
    const bookingsNoBalance = (bookingsNoBalanceRaw ?? []).filter((b: any) => {
      const policy = Array.isArray(b.booking_policies) ? b.booking_policies[0] : b.booking_policies;
      return policy?.requires_payment !== false && policyAllows(policy, "send_balance_emails");
    });

    if (bookingsNoBalance.length > 0) {
      // Check which ones actually don't have scheduled jobs
      const bookingIds = bookingsNoBalance.map(b => b.id);
      const { data: existingJobs } = await supabase
        .from("scheduled_jobs")
        .select("booking_id")
        .in("booking_id", bookingIds)
        .like("job_type", "balance%")
        .eq("status", "pending");

      const bookingsWithJobs = new Set((existingJobs || []).map(j => j.booking_id));
      const actualMissing = bookingsNoBalance.filter(b => !bookingsWithJobs.has(b.id));

      if (actualMissing.length > 0) {
        console.log(`[HIGH] Found ${actualMissing.length} bookings without balance jobs`);
        issues.push({
          type: "missing_balance_jobs",
          severity: "CRITICAL",
          count: actualMissing.length,
          description: `${actualMissing.length} bookings with deposit_paid have NO balance payment jobs. Guests will NOT receive payment reminders!`,
          bookings: actualMissing.map(b => ({
            reservation_number: b.reservation_number,
            event_date: b.event_date,
            guest_name: b.full_name,
            guest_email: b.email,
          })),
        });
      }
    }

    // =====================================================
    // 4. HIGH: Bookings sin host report jobs
    // =====================================================
    const today = new Date().toISOString().split('T')[0];
    const { data: bookingsNoHostRaw } = await supabase
      .from("bookings")
      .select("id, reservation_number, event_date, full_name, email, booking_policies(include_host_report, send_pre_event_30d, send_pre_event_7d, send_pre_event_1d)")
      .neq("status", "cancelled")
      .in("lifecycle_status", ["pre_event_ready", "in_progress"])
      .gte("event_date", today)
      .order("event_date", { ascending: true })
      .limit(100);
    // Skip bookings whose policy turns every 30/7/1-day step off (extra days of
    // a series, external blocks): no host report jobs is the expected state.
    // deno-lint-ignore no-explicit-any
    const bookingsNoHost = (bookingsNoHostRaw ?? []).filter((b: any) => {
      const policy = Array.isArray(b.booking_policies) ? b.booking_policies[0] : b.booking_policies;
      const allowed = allowedHostReportJobs(policy);
      return allowed.has("host_report_pre_start") || allowed.has("host_report_during") || allowed.has("host_report_post");
    });

    if (bookingsNoHost.length > 0) {
      const bookingIds = bookingsNoHost.map(b => b.id);
      
      // Check for existing host reports
      const { data: existingReports } = await supabase
        .from("booking_host_reports")
        .select("booking_id")
        .in("booking_id", bookingIds);
      
      // Check for pending host jobs
      const { data: existingHostJobs } = await supabase
        .from("scheduled_jobs")
        .select("booking_id")
        .in("booking_id", bookingIds)
        .like("job_type", "host_report%")
        .eq("status", "pending");

      const bookingsWithReports = new Set((existingReports || []).map(r => r.booking_id));
      const bookingsWithJobs = new Set((existingHostJobs || []).map(j => j.booking_id));
      
      const actualMissing = bookingsNoHost.filter(b => 
        !bookingsWithReports.has(b.id) && !bookingsWithJobs.has(b.id)
      );

      if (actualMissing.length > 0) {
        console.log(`[HIGH] Found ${actualMissing.length} bookings without host report jobs`);
        issues.push({
          type: "missing_host_jobs",
          severity: "HIGH",
          count: actualMissing.length,
          description: `${actualMissing.length} active bookings have NO host report jobs scheduled. Guests will NOT receive host report reminders!`,
          bookings: actualMissing.map(b => ({
            reservation_number: b.reservation_number,
            event_date: b.event_date,
            guest_name: b.full_name,
            guest_email: b.email,
          })),
        });
      }
    }

    // =====================================================
    // 5. MEDIUM: GHL sync failures
    // =====================================================
    const { data: ghlFailures } = await supabase
      .from("booking_events")
      .select(`
        id, booking_id, event_type, metadata, created_at,
        bookings!inner(reservation_number, event_date, full_name)
      `)
      .in("event_type", ["sync_to_ghl_failed", "ghl_sync_error"])
      .gt("created_at", twentyFourHoursAgo)
      .order("created_at", { ascending: false })
      .limit(20);

    if (ghlFailures && ghlFailures.length > 0) {
      console.log(`[MEDIUM] Found ${ghlFailures.length} GHL sync failures`);
      
      const failedDetails: FailedJobDetail[] = ghlFailures.map(evt => {
        const booking = evt.bookings as any;
        const metadata = evt.metadata as any;
        return {
          reservation_number: booking?.reservation_number || "Unknown",
          event_date: booking?.event_date || "Unknown",
          guest_name: booking?.full_name,
          job_type: evt.event_type,
          error_message: metadata?.error || metadata?.message || "GHL sync failed",
          failed_at: evt.created_at,
          attempts: 1,
          function_name: "sync-to-ghl",
        };
      });

      issues.push({
        type: "ghl_sync_failures",
        severity: "MEDIUM",
        count: ghlFailures.length,
        description: `${ghlFailures.length} GoHighLevel sync failures in last 24 hours.`,
        failed_jobs: failedDetails,
      });
    }

    // =====================================================
    // 6. CRITICAL: Bookings stuck in wrong lifecycle
    // =====================================================
    const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
    
    // Bookings past event date still in pre_event_ready
    const { data: stuckBookings } = await supabase
      .from("bookings")
      .select("id, reservation_number, event_date, full_name, lifecycle_status, payment_status")
      .eq("lifecycle_status", "pre_event_ready")
      .neq("status", "cancelled")
      .lt("event_date", yesterday)
      .limit(10);

    if (stuckBookings && stuckBookings.length > 0) {
      console.log(`[CRITICAL] Found ${stuckBookings.length} bookings stuck in wrong lifecycle`);
      issues.push({
        type: "stuck_lifecycle",
        severity: "CRITICAL",
        count: stuckBookings.length,
        description: `${stuckBookings.length} bookings have past event dates but are still in pre_event_ready. Lifecycle transitions may be broken!`,
        bookings: stuckBookings.map(b => ({
          reservation_number: b.reservation_number,
          event_date: b.event_date,
          guest_name: b.full_name,
        })),
      });
    }

    // =====================================================
    // 6b. CRITICAL: Bookings stuck in 'in_progress' past event date
    // =====================================================
    const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString().split('T')[0];
    
    const { data: stuckInProgress } = await supabase
      .from("bookings")
      .select("id, reservation_number, event_date, full_name")
      .eq("lifecycle_status", "in_progress")
      .neq("status", "cancelled")
      .lt("event_date", twoDaysAgo)
      .limit(10);

    if (stuckInProgress && stuckInProgress.length > 0) {
      console.log(`[CRITICAL] Found ${stuckInProgress.length} bookings stuck in in_progress`);
      issues.push({
        type: "stuck_in_progress",
        severity: "CRITICAL",
        count: stuckInProgress.length,
        description: `${stuckInProgress.length} bookings are still in 'in_progress' but event was 2+ days ago. Should be 'post_event' or 'completed'.`,
        bookings: stuckInProgress.map(b => ({
          reservation_number: b.reservation_number,
          event_date: b.event_date,
          guest_name: b.full_name,
        })),
      });
    }

    // =====================================================
    // 6c. Bookings stuck in pending_review: >48h waiting for the admin
    // checklist, or already fully paid without anyone approving. The balance
    // chain keeps charging regardless of confirmation, so a paid-but-unapproved
    // booking gets NO communication jobs until someone completes the checklist.
    // =====================================================
    const fortyEightHoursAgo = new Date(Date.now() - 48 * 3600000).toISOString();

    const { data: stalePendingReview } = await supabase
      .from("bookings")
      .select("id, reservation_number, event_date, full_name, payment_status, created_at")
      .eq("status", "pending_review")
      .or(`created_at.lt.${fortyEightHoursAgo},payment_status.eq.fully_paid`)
      .limit(10);

    if (stalePendingReview && stalePendingReview.length > 0) {
      const paid = stalePendingReview.filter(b =>
        b.payment_status === "deposit_paid" || b.payment_status === "fully_paid"
      );
      const severity: 'CRITICAL' | 'HIGH' = paid.length > 0 ? "CRITICAL" : "HIGH";
      console.log(`[${severity}] Found ${stalePendingReview.length} stale pending_review bookings (${paid.length} with payments)`);
      issues.push({
        type: "stale_pending_review",
        severity,
        count: stalePendingReview.length,
        description: `${stalePendingReview.length} bookings stuck in pending_review (>48h or already paid). No communication jobs exist until the admin checklist is completed — I02 and the 30/7/1 chain will NOT fire.`,
        bookings: stalePendingReview.map(b => ({
          reservation_number: b.reservation_number,
          event_date: b.event_date,
          guest_name: b.full_name,
          payment_status: b.payment_status,
          waiting_since: b.created_at,
        })),
      });
    }

    // =====================================================
    // 6d. HIGH: Policy mismatches (website bookings with wrong policy)
    // =====================================================
    const { data: policyMismatches } = await supabase
      .from("bookings")
      .select(`
        id, reservation_number, event_date, full_name, booking_origin,
        booking_policies!inner(policy_name)
      `)
      .eq("booking_origin", "website")
      .neq("status", "cancelled")
      .limit(20);

    if (policyMismatches && policyMismatches.length > 0) {
      const wrongPolicy = policyMismatches.filter(b => {
        const policy = (b.booking_policies as any)?.policy_name;
        // WEBSITE_FULL_FLOW and its manual-balance variants are all valid.
        return policy && !String(policy).startsWith("WEBSITE_");
      });

      if (wrongPolicy.length > 0) {
        console.log(`[HIGH] Found ${wrongPolicy.length} website bookings with wrong policy`);
        issues.push({
          type: "policy_mismatch",
          severity: "HIGH",
          count: wrongPolicy.length,
          description: `${wrongPolicy.length} website bookings have a non-website policy. Manual review required.`,
          bookings: wrongPolicy.slice(0, 5).map(b => ({
            reservation_number: b.reservation_number,
            event_date: b.event_date,
            guest_name: b.full_name,
          })),
        });
      }
    }

    // =====================================================
    // 6d. Check cron job health via verify-system-health
    // =====================================================
    try {
      console.log("Checking cron jobs health...");
      const cronResponse = await fetch(`${supabaseUrl}/functions/v1/verify-system-health`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${supabaseServiceKey}`,
        },
      });

      if (cronResponse.ok) {
        const cronData = await cronResponse.json();
        
        if (cronData.status === "critical" || cronData.inactive_crons?.length > 0) {
          console.log(`[CRITICAL] Cron health check failed: ${cronData.inactive_crons?.join(", ")}`);
          issues.push({
            type: "cron_jobs_down",
            severity: "CRITICAL",
            count: cronData.inactive_crons?.length || 1,
            description: `Cron jobs may not be running! ${cronData.inactive_crons?.join(", ") || "Check process-scheduled-jobs cron."}`,
          });
        } else if (cronData.status === "warning") {
          console.log(`[HIGH] Cron health check warning: ${cronData.metrics?.failed_jobs_count} failed jobs`);
        }
      }
    } catch (cronErr) {
      console.error("Error checking cron health:", cronErr);
    }
    // 7. Check for error events in booking_events
    // =====================================================
    const { data: errorEvents } = await supabase
      .from("booking_events")
      .select(`
        id, booking_id, event_type, metadata, created_at,
        bookings!inner(reservation_number, event_date, full_name)
      `)
      .or("event_type.ilike.%error%,event_type.ilike.%failed%")
      .gt("created_at", twentyFourHoursAgo)
      .order("created_at", { ascending: false })
      .limit(30);

    if (errorEvents && errorEvents.length > 0) {
      // Filter out already counted GHL failures
      const nonGhlErrors = errorEvents.filter(e => 
        !e.event_type.includes("ghl") && !e.event_type.includes("sync_to_ghl")
      );

      if (nonGhlErrors.length > 0) {
        console.log(`[HIGH] Found ${nonGhlErrors.length} error events in last 24h`);
        
        const failedDetails: FailedJobDetail[] = nonGhlErrors.map(evt => {
          const booking = evt.bookings as any;
          const metadata = evt.metadata as any;
          return {
            reservation_number: booking?.reservation_number || "Unknown",
            event_date: booking?.event_date || "Unknown",
            guest_name: booking?.full_name,
            job_type: evt.event_type,
            error_message: metadata?.error || metadata?.message || metadata?.reason || "Error occurred",
            failed_at: evt.created_at,
            attempts: 1,
            function_name: extractFunctionFromEventType(evt.event_type),
          };
        });

        const errorGroups = groupByFunction(failedDetails);

        issues.push({
          type: "booking_error_events",
          severity: "HIGH",
          count: nonGhlErrors.length,
          description: `${nonGhlErrors.length} error events logged in last 24 hours across Edge Functions.`,
          failed_jobs: failedDetails.slice(0, 10), // Limit to 10 most recent
          error_groups: errorGroups,
        });
      }
    }

    // =====================================================
    // 7b. Gmail draft agent errors (composio-gmail-webhook)
    // =====================================================
    const { data: draftErrors } = await supabase
      .from("gmail_draft_log")
      .select("id, from_email, subject, error_detail, created_at")
      .eq("decision", "error")
      .gt("created_at", twentyFourHoursAgo)
      .order("created_at", { ascending: false })
      .limit(20);

    if (draftErrors && draftErrors.length > 0) {
      const creditErrors = draftErrors.filter(e =>
        (e.error_detail || "").toLowerCase().includes("credit balance")
      );
      console.log(`[${creditErrors.length ? "CRITICAL" : "HIGH"}] Found ${draftErrors.length} gmail draft errors in last 24h`);

      const failedDetails: FailedJobDetail[] = draftErrors.map(e => ({
        reservation_number: e.from_email || "unknown sender",
        event_date: (e.subject || "").slice(0, 60),
        job_type: "gmail_draft",
        error_message: (e.error_detail || "unknown error").slice(0, 200),
        failed_at: e.created_at,
        attempts: 1,
        function_name: "composio-gmail-webhook",
      }));

      issues.push({
        type: "gmail_draft_errors",
        severity: creditErrors.length > 0 ? "CRITICAL" : "HIGH",
        count: draftErrors.length,
        description: creditErrors.length > 0
          ? `Anthropic API credits exhausted — ${creditErrors.length} inbound emails got NO draft reply. Recharge at console.anthropic.com > Billing. This also affects Discipline Rift if it shares the key.`
          : `${draftErrors.length} errors in the Gmail draft agent (composio-gmail-webhook) in the last 24 hours. Inbound emails may be going unanswered.`,
        failed_jobs: failedDetails.slice(0, 10),
        error_groups: groupByFunction(failedDetails),
      });
    }

    // =====================================================
    // 7c. Stripe payment redirect target reachable
    // =====================================================
    // Balance/invoice/addon Stripe sessions redirect customers to
    // FRONTEND_URL (or its fallback) after paying. If that target stops
    // serving the app, every payer lands on a broken page right after being
    // charged — the Aug 2026 "lovable error at checkout" incident.
    //
    // A 200 is NOT enough: the .com domain is a parked GoDaddy lander that
    // answers 200 and bounces to /lander, and would sail through a status-only
    // check. So require the SPA mount point in the body — parking pages and
    // Lovable's "Project not found" both lack it.
    try {
      const redirectTarget = `${getFrontendUrl()}/booking-confirmation`;
      const res = await fetch(redirectTarget, {
        method: "GET",
        redirect: "follow",
        signal: AbortSignal.timeout(10000),
      });
      const body = res.ok ? await res.text() : "";
      const servesApp = body.includes('id="root"');

      if (!res.ok || !servesApp) {
        const reason = res.ok
          ? `responded 200 but did not serve the app (no SPA mount point found — likely a parked domain or a placeholder page)`
          : `returned HTTP ${res.status}`;
        console.log(`[CRITICAL] Payment redirect target ${reason}: ${redirectTarget}`);
        issues.push({
          type: "payment_redirect_unreachable",
          severity: "CRITICAL",
          count: 1,
          description: `Post-payment confirmation page ${redirectTarget} ${reason}. Every customer paying a balance/invoice right now hits a broken page after being charged. Check that the site is published and FRONTEND_URL points to the domain that actually serves the app.`,
        });
      }
    } catch (redirectError) {
      const message = redirectError instanceof Error ? redirectError.message : String(redirectError);
      console.log(`[CRITICAL] Payment redirect target unreachable: ${message}`);
      issues.push({
        type: "payment_redirect_unreachable",
        severity: "CRITICAL",
        count: 1,
        description: `Post-payment confirmation page could not be reached (${message}). Every customer paying a balance/invoice right now hits an error page after being charged. Check that the site is published and FRONTEND_URL points to the live domain.`,
      });
    }

    // =====================================================
    // 7d. Popup still producing leads
    // =====================================================
    // The popup writes straight from the visitor's browser, so a broken form
    // leaves no server error behind. Silence is the only signal we get.
    //
    // anon can write created_at (or leave it NULL), so only timestamps not in
    // the future count: otherwise one forged row, which DESC order would rank
    // first, could mute this alert for good. Bots inserting fresh rows can still
    // reset the window; that needs a protected capture endpoint to close.
    const { data: lastLead, error: lastLeadError } = await supabase
      .from("popup_leads")
      .select("created_at")
      .lte("created_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (lastLeadError) {
      console.log(`[MEDIUM] Could not read popup_leads: ${lastLeadError.message}`);
      issues.push({
        type: "lead_capture_check_failed",
        severity: "MEDIUM",
        count: 1,
        description: `Could not read popup_leads to confirm the website popup is still producing leads: ${lastLeadError.message}`,
      });
    } else if (!lastLead) {
      console.log("[MEDIUM] popup_leads has no row with a valid timestamp");
      issues.push({
        type: "lead_capture_check_failed",
        severity: "MEDIUM",
        count: 1,
        description: "popup_leads has no row with a valid timestamp, so the website popup could not be confirmed as working. The table was populated before, so check whether its rows were removed.",
      });
    } else {
      const silentDays = leadSilenceDays(lastLead.created_at, new Date());
      if (silentDays !== null) {
        console.log(`[HIGH] No popup leads for ${silentDays} days (last: ${lastLead.created_at})`);
        issues.push({
          type: "lead_capture_silent",
          severity: "HIGH",
          count: 1,
          description: `No website popup leads for ${silentDays} days (alert threshold: ${LEAD_SILENCE_THRESHOLD_DAYS}, last lead: ${lastLead.created_at}). The form may be failing for every visitor. Submit it on ${getFrontendUrl()} and check for the error "We could not submit your information." If it works, the drop is traffic, not the form.`,
        });
      }
    }

    // =====================================================
    // 7e. Errors in visitors' and staff browsers
    // =====================================================
    // A page that breaks in the browser leaves no server error: the staff
    // portal failed for every staff member 11/30-12/3 and nothing alerted.
    // Browsers report through log_client_error into client_errors.
    const { data: browserErrors, error: browserErrorsError } = await supabase
      .from("client_errors")
      .select("source, message, path, occurrences, last_seen")
      .gt("last_seen", twentyFourHoursAgo)
      .order("occurrences", { ascending: false })
      .limit(500);

    if (browserErrorsError) {
      console.log(`[MEDIUM] Could not read client_errors: ${browserErrorsError.message}`);
      issues.push({
        type: "browser_errors_check_failed",
        severity: "MEDIUM",
        count: 1,
        description: `Could not read client_errors to check for errors in visitors' browsers: ${browserErrorsError.message}`,
      });
    } else {
      const browserIssue = browserErrorIssue(browserErrors ?? []);
      if (browserIssue) {
        console.log(`[HIGH] ${browserIssue.count} browser errors in last 24h`);
        issues.push(browserIssue);
      }
    }

    const retentionCutoff = new Date(Date.now() - BROWSER_ERROR_RETENTION_DAYS * 86_400_000).toISOString();
    const { error: pruneError } = await supabase.from("client_errors").delete().lt("last_seen", retentionCutoff);
    if (pruneError) console.log(`[WARN] Could not prune old client_errors: ${pruneError.message}`);

    // =====================================================
    // 7f. Production Schedule uploads not deleted after the event
    // =====================================================
    // production-media-purge (pg_cron, daily) deletes guest uploads 4 hours
    // after the event, and the page tells guests it does. The cron does not
    // read the response, so a failing purge would only show up here.
    const { data: overdueMedia, error: overdueMediaError } = await supabase.rpc("production_media_overdue");
    if (overdueMediaError) {
      console.log(`[MEDIUM] Could not check production media purge: ${overdueMediaError.message}`);
      issues.push({
        type: "production_media_purge_check_failed",
        severity: "MEDIUM",
        count: 1,
        description: `Could not check that Production Schedule uploads are deleted after events: ${overdueMediaError.message}`,
      });
    } else {
      const row = (Array.isArray(overdueMedia) ? overdueMedia[0] : overdueMedia) as
        | { files: number; bookings: number; reservation_numbers: string[] | null }
        | null;
      if (row && Number(row.files) > 0) {
        console.log(`[HIGH] ${row.files} production upload(s) still stored 2+ days after the event`);
        issues.push({
          type: "production_media_not_purged",
          severity: "HIGH",
          count: Number(row.files),
          description: `${row.files} Production Schedule file(s) from ${row.bookings} past event(s) are still stored 2+ days after the event (${(row.reservation_numbers ?? []).join(", ")}). Guests are told files are deleted after the event. Check the production-media-purge logs and the pg_cron job "production-media-purge".`,
        });
      }
    }

    // =====================================================
    // 8. Send alert email if issues found
    // =====================================================
    if (issues.length > 0) {
      console.log(`[ALERT] Found ${issues.length} issue categories, sending email alert...`);
      
      // Calculate totals
      const totalProblems = issues.reduce((sum, i) => sum + i.count, 0);
      const criticalCount = issues.filter(i => i.severity === 'CRITICAL').length;
      const highCount = issues.filter(i => i.severity === 'HIGH').length;
      const publicIssues = issues.map(publicIssueSummary);

      // One office email per Orlando day (X2-07): claim the day before
      // sending. The claim row also replaces the old booking_events audit
      // insert, which the booking_id FK always rejected (X2-16).
      const alertDate = orlandoDate();
      const { data: claimRows, error: claimError } = await supabase
        .from("health_check_alert_claims")
        .upsert(
          {
            alert_date: alertDate,
            issues_count: issues.length,
            total_problems: totalProblems,
            critical_count: criticalCount,
            high_count: highCount,
          },
          { onConflict: "alert_date", ignoreDuplicates: true },
        )
        .select("alert_date");

      if (claimError) {
        // Without the claim we cannot tell whether today's email already went
        // out; skip the email rather than risk a second one.
        console.error("[ALERT] Could not claim today's alert:", claimError);
        return new Response(JSON.stringify({
          ok: false,
          alert_sent: false,
          reason: "alert_claim_failed",
          issues_count: issues.length,
          issues: publicIssues,
        }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (!claimRows || claimRows.length === 0) {
        console.log(`[ALERT] Office already emailed for ${alertDate}; not sending again`);
        return new Response(JSON.stringify({
          ok: true,
          alert_sent: false,
          reason: "already_sent_today",
          alert_date: alertDate,
          issues_count: issues.length,
          total_problems: totalProblems,
          critical: criticalCount,
          high: highCount,
          issues: publicIssues,
        }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      try {
        await sendAlertEmail(issues);
        console.log("[ALERT] Email sent successfully");

        return new Response(JSON.stringify({
          ok: true,
          alert_sent: true,
          alert_date: alertDate,
          issues_count: issues.length,
          total_problems: totalProblems,
          critical: criticalCount,
          high: highCount,
          issues: publicIssues,
        }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      } catch (emailError) {
        console.error("[ALERT] Failed to send email:", emailError);
        // Release the claim so a later run today can retry.
        const { error: releaseError } = await supabase
          .from("health_check_alert_claims")
          .delete()
          .eq("alert_date", alertDate);
        if (releaseError) console.error("[ALERT] Could not release today's claim:", releaseError);

        return new Response(JSON.stringify({
          ok: false,
          alert_sent: false,
          issues_count: issues.length,
          issues: publicIssues,
          error: "Failed to send email: " + (emailError instanceof Error ? emailError.message : "Unknown error"),
        }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // =====================================================
    // 9. All healthy
    // =====================================================
    console.log("[SUCCESS] No issues found, system is healthy");
    
    return new Response(JSON.stringify({
      ok: true,
      alert_sent: false,
      message: "System running correctly - no alert required",
      checked_at: new Date().toISOString(),
    }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  } catch (error: unknown) {
    console.error("Error in daily-health-check:", error);
    const errorMessage = error instanceof Error ? error.message : "Internal server error";
    
    return new Response(JSON.stringify({ 
      ok: false,
      error: errorMessage 
    }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

/**
 * Extract function name from job_type
 */
function extractFunctionName(jobType: string): string {
  const mapping: Record<string, string> = {
    "balance_retry_1": "create-balance-payment-link",
    "balance_retry_2": "create-balance-payment-link",
    "balance_retry_3": "create-balance-payment-link",
    "create_balance_payment_link": "create-balance-payment-link",
    "host_report_pre_start": "schedule-host-report-reminders",
    "host_report_during": "schedule-host-report-reminders",
    "host_report_post": "schedule-host-report-reminders",
    "set_lifecycle_in_progress": "process-scheduled-jobs",
    "set_lifecycle_post_event": "process-scheduled-jobs",
  };
  return mapping[jobType] || jobType;
}

/**
 * Extract function name from event_type
 */
function extractFunctionFromEventType(eventType: string): string {
  if (eventType.includes("balance")) return "create-balance-payment-link";
  if (eventType.includes("host_report")) return "schedule-host-report-reminders";
  if (eventType.includes("ghl") || eventType.includes("sync")) return "sync-to-ghl";
  if (eventType.includes("lifecycle")) return "process-scheduled-jobs";
  if (eventType.includes("booking_confirmation")) return "send-booking-confirmation";
  if (eventType.includes("staff")) return "send-staff-assignment";
  return "unknown";
}

/**
 * Group failed jobs by function name
 */
function groupByFunction(jobs: FailedJobDetail[]): ErrorGroup[] {
  const groups: Record<string, ErrorGroup> = {};
  
  for (const job of jobs) {
    const key = job.function_name || "unknown";
    if (!groups[key]) {
      groups[key] = {
        function_name: key,
        error_pattern: job.error_message.substring(0, 100),
        count: 0,
        bookings: [],
      };
    }
    groups[key].count++;
    groups[key].bookings.push(job);
  }
  
  return Object.values(groups).sort((a, b) => b.count - a.count);
}

/**
 * Send alert email with detailed issues
 */
async function sendAlertEmail(issues: HealthIssue[]): Promise<void> {
  const gmailUser = Deno.env.get("GMAIL_USER");
  const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");

  if (!gmailUser || !gmailPassword) {
    throw new Error("Email service not configured - GMAIL_USER or GMAIL_APP_PASSWORD missing");
  }

  console.log(`Sending alert email to orlandoglobalministries@gmail.com from ${gmailUser}`);

  const client = new SMTPClient({
    connection: {
      hostname: "smtp.gmail.com",
      port: 465,
      tls: true,
      auth: {
        username: gmailUser,
        password: gmailPassword,
      },
    },
  });

  const criticalCount = issues.filter(i => i.severity === 'CRITICAL').length;
  const highCount = issues.filter(i => i.severity === 'HIGH').length;
  const totalProblems = issues.reduce((sum, i) => sum + i.count, 0);
  
  const subject = criticalCount > 0 
    ? `[CRITICAL] OEV: ${totalProblems} system problem(s) require immediate attention`
    : highCount > 0
    ? `[ALERT] OEV: ${totalProblems} issue(s) detected`
    : `[INFO] OEV: ${totalProblems} issue(s) detected`;

  const emailHTML = generateAlertHTML(issues);

  await client.send({
    from: `"Orlando Event Venue" <${gmailUser}>`,
    to: "orlandoglobalministries@gmail.com",
    subject: subject,
    html: emailHTML,
  });

  await client.close();
  console.log("Alert email sent successfully");
}

/**
 * Generate simple HTML email (avoiding encoding issues)
 */
function generateAlertHTML(issues: HealthIssue[]): string {
  const sortedIssues = issues.sort((a, b) => {
    const order = { CRITICAL: 1, HIGH: 2, MEDIUM: 3 };
    return order[a.severity] - order[b.severity];
  });

  const criticalCount = sortedIssues.filter(i => i.severity === 'CRITICAL').length;
  const highCount = sortedIssues.filter(i => i.severity === 'HIGH').length;
  const totalProblems = sortedIssues.reduce((sum, i) => sum + i.count, 0);

  let issuesHTML = '';
  
  for (const issue of sortedIssues) {
    const severityColor = issue.severity === 'CRITICAL' ? '#dc2626' : 
                          issue.severity === 'HIGH' ? '#ea580c' : '#ca8a04';
    const severityBg = issue.severity === 'CRITICAL' ? '#fef2f2' : 
                       issue.severity === 'HIGH' ? '#fff7ed' : '#fefce8';
    
    issuesHTML += `<div style="border-left:4px solid ${severityColor};background:${severityBg};padding:15px;margin:15px 0;">`;
    issuesHTML += `<p style="margin:0 0 10px;font-weight:bold;color:${severityColor};">[${issue.severity}] ${issue.type.toUpperCase()}</p>`;
    issuesHTML += `<p style="margin:0 0 10px;">${issue.description}</p>`;
    
    // Show error groups if available
    if (issue.error_groups && issue.error_groups.length > 0) {
      issuesHTML += `<p style="margin:10px 0 5px;font-weight:bold;">Errors by Function:</p>`;
      for (const group of issue.error_groups.slice(0, 5)) {
        issuesHTML += `<p style="margin:2px 0;font-size:13px;">- ${group.function_name}: ${group.count} failure(s)</p>`;
      }
    }
    
    // Show affected bookings
    if (issue.bookings && issue.bookings.length > 0) {
      issuesHTML += `<p style="margin:10px 0 5px;font-weight:bold;">Affected Bookings:</p>`;
      for (const booking of issue.bookings.slice(0, 5)) {
        const eventDate = new Date(booking.event_date).toLocaleDateString('en-US', {
          month: 'short', day: 'numeric', year: 'numeric'
        });
        issuesHTML += `<p style="margin:2px 0;font-size:13px;">- ${booking.reservation_number} | ${eventDate}`;
        if (booking.guest_name) issuesHTML += ` | ${booking.guest_name}`;
        issuesHTML += `</p>`;
      }
      if (issue.bookings.length > 5) {
        issuesHTML += `<p style="margin:2px 0;font-size:12px;color:#666;">...and ${issue.bookings.length - 5} more</p>`;
      }
    }
    
    // Show failed job details
    if (issue.failed_jobs && issue.failed_jobs.length > 0 && !issue.bookings) {
      issuesHTML += `<p style="margin:10px 0 5px;font-weight:bold;">Failed Jobs:</p>`;
      for (const job of issue.failed_jobs.slice(0, 5)) {
        const eventDate = new Date(job.event_date).toLocaleDateString('en-US', {
          month: 'short', day: 'numeric', year: 'numeric'
        });
        issuesHTML += `<p style="margin:2px 0;font-size:13px;">- ${job.reservation_number} | ${eventDate} | ${job.job_type}</p>`;
        issuesHTML += `<p style="margin:2px 0 5px 15px;font-size:12px;color:#666;">Error: ${job.error_message.substring(0, 80)}${job.error_message.length > 80 ? '...' : ''}</p>`;
      }
      if (issue.failed_jobs.length > 5) {
        issuesHTML += `<p style="margin:2px 0;font-size:12px;color:#666;">...and ${issue.failed_jobs.length - 5} more</p>`;
      }
    }
    
    issuesHTML += `</div>`;
  }

  const now = new Date().toLocaleString('en-US', { timeZone: 'America/New_York' });

  return `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"></head>
<body style="font-family:Arial,sans-serif;padding:20px;background:#f5f5f5;">
<div style="max-width:650px;margin:0 auto;background:white;padding:30px;">

<h1 style="color:#dc2626;margin:0 0 5px;">OEV SYSTEM ALERT</h1>
<p style="margin:0 0 20px;color:#666;">Orlando Event Venue - Automation Health Check</p>

<div style="background:#fee2e2;padding:15px;margin:20px 0;border-radius:4px;">
<p style="margin:0;font-size:18px;font-weight:bold;">${totalProblems} Problem(s) Detected</p>
${criticalCount > 0 ? `<p style="margin:5px 0 0;color:#dc2626;font-weight:bold;">${criticalCount} CRITICAL - Immediate action required</p>` : ''}
${highCount > 0 ? `<p style="margin:5px 0 0;color:#ea580c;">${highCount} HIGH PRIORITY</p>` : ''}
</div>

${issuesHTML}

<div style="background:#eff6ff;padding:15px;margin:20px 0;border-radius:4px;">
<p style="margin:0;font-weight:bold;">Recommended Actions:</p>
<p style="margin:10px 0 0;">1. Check the process-scheduled-jobs cron is running (every 5 minutes)</p>
<p style="margin:5px 0 0;">2. Review failed jobs in scheduled_jobs table</p>
<p style="margin:5px 0 0;">3. Check Edge Function logs for detailed error traces</p>
<p style="margin:5px 0 0;">4. The auto-repair system runs hourly at :15 to fix missing jobs</p>
</div>

<div style="margin:30px 0 0;color:#666;font-size:12px;border-top:1px solid #ddd;padding-top:15px;">
<p style="margin:0;font-weight:bold;">Orlando Event Venue Team</p>
<p style="margin:4px 0 0;">3847 E Colonial Dr, Orlando, FL 32803</p>
<p style="margin:2px 0 0;">Orlandoeventvenue@gmail.com | (407) 974-5979</p>
<p style="margin:8px 0 0;color:#999;">Automated health check, sent only when issues detected. Checked at: ${now} EST</p>
</div>

</div>
</body>
</html>`;
}
