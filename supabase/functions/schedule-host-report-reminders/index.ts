import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { authorizeInternalCaller } from "../_shared/caller-auth.ts";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { shouldClearHostReportStep } from "../_shared/reschedule-plan.ts";

import { withBuild } from "../_shared/build-info.ts";
import { allowedHostReportJobs, eventEndLocal, hostReportJobForStep, reminderAnchorTime } from "../_shared/guest-timeline.ts";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const ALERT_EMAIL = "orlandoglobalministries@gmail.com";

/**
 * Send instant critical failure alert email
 */
async function sendCriticalAlert(functionName: string, reservationNumber: string, errorMsg: string, bookingId?: string): Promise<void> {
  try {
    const gmailUser = Deno.env.get("GMAIL_USER");
    const gmailPassword = Deno.env.get("GMAIL_APP_PASSWORD");
    if (!gmailUser || !gmailPassword) return;

    const client = new SMTPClient({
      connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: gmailUser, password: gmailPassword } },
    });

    const timestamp = new Date().toLocaleString("en-US", { timeZone: "America/New_York" });
    const html = `<html><body style="font-family:Arial;padding:20px;"><h2 style="color:#dc2626;">CRITICAL FAILURE: ${functionName}</h2><p><b>Reservation:</b> ${reservationNumber}</p><p><b>Error:</b> ${errorMsg}</p><p><b>Time:</b> ${timestamp} ET</p>${bookingId ? `<p><b>Booking ID:</b> ${bookingId}</p>` : ""}<p style="margin-top:20px;color:#666;">This is an automated alert - immediate action required.</p></body></html>`;

    await client.send({
      from: `"OEV Alert" <${gmailUser}>`,
      to: ALERT_EMAIL,
      subject: `🚨 CRITICAL: ${functionName} Failed for ${reservationNumber}`,
      html,
    });
    await client.close();
    console.log(`[ALERT] Critical failure alert sent for ${reservationNumber}`);
  } catch (alertErr) {
    console.error("[ALERT] Failed to send critical alert:", alertErr);
  }
}

/**
 * Log critical error to booking_events table
 */
async function logCriticalError(supabase: any, bookingId: string, functionName: string, error: Error): Promise<void> {
  try {
    await supabase.from("booking_events").insert({
      booking_id: bookingId,
      event_type: `${functionName.replace(/-/g, "_")}_critical_failure`,
      channel: "system",
      metadata: {
        error_message: error.message,
        error_stack: error.stack?.substring(0, 500),
        timestamp: new Date().toISOString(),
        requires_manual_intervention: true,
      },
    });
  } catch (logErr) {
    console.error("Failed to log critical error:", logErr);
  }
}
const ORLANDO_TZ = "America/New_York";

/**
 * Millisecond offset of a timezone at a given instant (offset = tzWallClock - UTC).
 */
function tzOffsetMs(date: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hour12: false,
  });
  const parts: Record<string, string> = {};
  for (const p of dtf.formatToParts(date)) parts[p.type] = p.value;
  const asIfUtc = Date.UTC(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    parts.hour === "24" ? 0 : Number(parts.hour), Number(parts.minute), Number(parts.second),
  );
  return asIfUtc - date.getTime();
}

/**
 * Converts a date + time string interpreted as Orlando local time (America/New_York,
 * DST-aware) to the corresponding UTC Date. Used by every schedule computed here:
 * the host_report_step milestones and the one_hour_report.
 */
function orlandoLocalToUTC(dateStr: string, timeStr: string): Date {
  const asUtcMs = Date.parse(`${dateStr}T${timeStr}Z`);
  const offset = tzOffsetMs(new Date(asUtcMs), ORLANDO_TZ);
  return new Date(asUtcMs - offset);
}

serve(withBuild(async (req) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // Read once: the catch block below needs the booking id, and a request body
  // cannot be read twice (the old req.clone() after req.json() threw, so the
  // failure alert never went out, X2-44).
  let alertBookingId: string | null = null;

  try {
    const body = await req.json();
    const booking_id = body.booking_id;
    alertBookingId = typeof booking_id === "string" ? booking_id : null;
    let force_reschedule = body.force_reschedule === true;

    if (!booking_id) {
      return new Response(JSON.stringify({ error: "booking_id is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log("=== schedule-host-report-reminders ===");
    console.log("Processing booking:", booking_id);
    console.log("Force reschedule:", force_reschedule);

    // Initialize Supabase client
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // force_reschedule cancels and rebuilds jobs, so only trusted callers may
    // set it (X2-11): another edge function (service role), the database
    // (internal secret: auto_fix_missing_jobs) or a signed-in admin. Anyone
    // else still gets the normal, duplicate-safe scheduling pass.
    let forceRescheduleIgnored = false;
    if (force_reschedule) {
      const caller = await authorizeInternalCaller(req, supabase);
      if (!caller.ok) {
        console.warn("force_reschedule ignored: caller is not service, internal or admin");
        force_reschedule = false;
        forceRescheduleIgnored = true;
      }
    }

    // Fetch booking details
    const { data: booking, error: bookingError } = await supabase
      .from("bookings")
      .select("*, booking_policies(include_host_report, send_pre_event_30d, send_pre_event_7d, send_pre_event_1d)")
      .eq("id", booking_id)
      .single();

    if (bookingError || !booking) {
      console.error("Booking not found:", bookingError);
      return new Response(JSON.stringify({ error: "Booking not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const responseData: Record<string, unknown> = {
      success: true,
      booking_id,
      reservation_number: booking.reservation_number,
    };
    if (forceRescheduleIgnored) responseData.force_reschedule_ignored = true;

    // Check if host report is already completed
    const { data: hostReports } = await supabase
      .from("booking_host_reports")
      .select("id")
      .eq("booking_id", booking_id)
      .limit(1);

    const hostReportCompleted = hostReports && hostReports.length > 0;

    if (hostReportCompleted) {
      console.log("Host report already completed - cancelling any pending jobs");
      
      // Cancel any pending host report jobs
      const { data: pendingJobs, error: cancelError } = await supabase
        .from("scheduled_jobs")
        .update({ 
          status: "cancelled", 
          last_error: "host_report_already_completed",
          updated_at: new Date().toISOString() 
        })
        .eq("booking_id", booking_id)
        .in("job_type", ["host_report_pre_start", "host_report_during", "host_report_post", "one_hour_report"])
        .eq("status", "pending")
        .select();

      if (cancelError) {
        console.error("Error cancelling pending jobs:", cancelError);
      } else if (pendingJobs && pendingJobs.length > 0) {
        console.log(`Cancelled ${pendingJobs.length} pending host report jobs`);
      }

      responseData.host_report_completed = true;
      responseData.action = "cancelled_pending_jobs";
      responseData.jobs_cancelled = pendingJobs?.length || 0;

      return new Response(JSON.stringify(responseData), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Must have event_date to proceed
    if (!booking.event_date) {
      console.error("Booking has no event_date - cannot schedule host report reminders");
      return new Response(JSON.stringify({ 
        error: "Booking has no event_date",
        booking_id 
      }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Reminder anchor in Orlando time. CM2-06: daily bookings start right
    // after midnight (00:01), so anchoring on start_time would fire the
    // 30/7/1-day steps at night. Daily bookings use 10:00 AM; hourly ones
    // keep their start time.
    const anchorTime = reminderAnchorTime(booking.booking_type, booking.start_time);
    const eventStartOrlando: Date = orlandoLocalToUTC(booking.event_date, anchorTime);
    console.log(`${booking.booking_type} booking - reminder anchor (Orlando): ${anchorTime}`);

    console.log(`Event start (UTC): ${eventStartOrlando.toISOString()}`);

    const now = new Date();
    const nowMs = now.getTime();
    const eventStartMs = eventStartOrlando.getTime();
    console.log(`Current time (UTC): ${now.toISOString()}`);

    // Calculate the three timestamps for host report email scheduling:
    // pre_start = event_start - 30 days
    const PRE_START_DAYS = 30;
    const t_pre_start_ms = eventStartMs - PRE_START_DAYS * 24 * 60 * 60 * 1000;
    // during_event = event_start - 7 days
    const DURING_DAYS = 7;
    const t_during_event_ms = eventStartMs - DURING_DAYS * 24 * 60 * 60 * 1000;
    // post_event = event_start - 1 day
    const POST_DAYS = 1;
    const t_post_event_ms = eventStartMs - POST_DAYS * 24 * 60 * 60 * 1000;

    console.log(`Host report scheduled times (UTC):`);
    console.log(`  pre_start (event-${PRE_START_DAYS}d): ${new Date(t_pre_start_ms).toISOString()}`);
    console.log(`  during_event (event-${DURING_DAYS}d): ${new Date(t_during_event_ms).toISOString()}`);
    console.log(`  post_event (event-${POST_DAYS}d): ${new Date(t_post_event_ms).toISOString()}`);

    // SMART CATCH-UP: Pick ONLY ONE immediate step, create only FUTURE jobs
    // Rule: for short-notice bookings, don't send 2-3 emails at once
    let immediateStep: string | null = null;
    const jobsToCreate: { job_type: string; run_at: string }[] = [];

    // Priority order: check from closest to event → furthest
    if (nowMs >= t_post_event_ms) {
      // We're within 1 day of event start (or past it) → set post_event immediately
      // NO jobs created - all email times have passed
      immediateStep = "post_event";
      console.log("CATCH-UP: now >= event-1d → setting post_event immediately, no jobs");
    } else if (nowMs >= t_during_event_ms) {
      // We're within 7 days but more than 1 day out → set during_event immediately
      // Only create post_event job (it's still in the future)
      immediateStep = "during_event";
      if (t_post_event_ms > nowMs) {
        jobsToCreate.push({
          job_type: "host_report_post",
          run_at: new Date(t_post_event_ms).toISOString(),
        });
        console.log("CATCH-UP: now >= event-7d → during_event immediate + scheduling post_event job");
      } else {
        console.log("CATCH-UP: now >= event-7d → during_event immediate, post_event already passed");
      }
    } else if (nowMs >= t_pre_start_ms) {
      // We're within 30 days but more than 7 days out → set pre_start immediately
      // Only create during_event and post_event if they're still in the future
      immediateStep = "pre_start";
      console.log("CATCH-UP: now >= event-30d → pre_start immediate");
      if (t_during_event_ms > nowMs) {
        jobsToCreate.push({
          job_type: "host_report_during",
          run_at: new Date(t_during_event_ms).toISOString(),
        });
        console.log("  + scheduling during_event job");
      }
      if (t_post_event_ms > nowMs) {
        jobsToCreate.push({
          job_type: "host_report_post",
          run_at: new Date(t_post_event_ms).toISOString(),
        });
        console.log("  + scheduling post_event job");
      }
    } else {
      // Event is > 30 days away → no immediate step, schedule all 3 jobs
      console.log("Event > 30 days away → scheduling all 3 jobs, no immediate step");
      jobsToCreate.push({
        job_type: "host_report_pre_start",
        run_at: new Date(t_pre_start_ms).toISOString(),
      });
      jobsToCreate.push({
        job_type: "host_report_during",
        run_at: new Date(t_during_event_ms).toISOString(),
      });
      jobsToCreate.push({
        job_type: "host_report_post",
        run_at: new Date(t_post_event_ms).toISOString(),
      });
    }

    // ===============================
    // ONE HOUR REPORT (guest report closeout trigger)
    // ===============================
    // Fires 1 hour before the event END so GHL sends the Guest Report
    // email/SMS while the host is still on site. One-shot: never re-fires.
    // (A reschedule to another day reopens it in the reschedule_booking RPC.)
    if (booking.one_hour_report !== "true") {
      // CM2-02: one end rule (_booking_event_end_at, also used by the Event
      // Page). A daily booking ending 23:59 gets this at 22:59.
      const endLocal = eventEndLocal(booking.event_date, booking.start_time, booking.end_time);
      const eventEndOrlando: Date = orlandoLocalToUTC(endLocal.date, endLocal.time);

      if (nowMs > eventEndOrlando.getTime()) {
        console.log("one_hour_report: event already ended - not scheduling");
      } else {
        const t_one_hour_ms = eventEndOrlando.getTime() - 60 * 60 * 1000;
        // Smart catch-up: if end-1h already passed, run on the next cron tick
        const runAtMs = Math.max(t_one_hour_ms, nowMs);

        jobsToCreate.push({
          job_type: "one_hour_report",
          run_at: new Date(runAtMs).toISOString(),
        });
        console.log(
          `one_hour_report job queued: run_at=${new Date(runAtMs).toISOString()} ` +
          `(event end ${eventEndOrlando.toISOString()}, catch_up=${runAtMs !== t_one_hour_ms})`
        );
      }
    } else {
      console.log("one_hour_report already 'true' - not scheduling (one-shot)");
    }

    // CM2-15: drop the steps the booking's policy turns off
    // (include_host_report, send_pre_event_30d/7d/1d). EXTERNAL_BLOCK_FLOW
    // bookings marked "no host report" still got every step before.
    const hostPolicy = Array.isArray(booking.booking_policies) ? booking.booking_policies[0] : booking.booking_policies;
    const allowedJobs = allowedHostReportJobs(hostPolicy);
    const plannedImmediateStep = immediateStep;
    if (immediateStep && !allowedJobs.has(hostReportJobForStep(immediateStep) ?? "")) {
      console.log(`[POLICY_SKIP] immediate step ${immediateStep} is off for this policy`);
      immediateStep = null;
    }
    for (let i = jobsToCreate.length - 1; i >= 0; i--) {
      if (!allowedJobs.has(jobsToCreate[i].job_type)) {
        console.log(`[POLICY_SKIP] ${jobsToCreate[i].job_type} is off for this policy`);
        jobsToCreate.splice(i, 1);
      }
    }

    // If there's an immediate step to set
    if (immediateStep) {
      // Only update if different from current
      if (booking.host_report_step !== immediateStep) {
        console.log(`Updating host_report_step from '${booking.host_report_step}' to '${immediateStep}'`);
        
        const { error: updateError } = await supabase
          .from("bookings")
          .update({ 
            host_report_step: immediateStep,
            updated_at: new Date().toISOString()
          })
          .eq("id", booking_id);

        if (updateError) {
          console.error("Failed to update host_report_step:", updateError);
        } else {
          // Log the event
          await supabase.from("booking_events").insert({
            booking_id: booking_id,
            event_type: "host_report_step_set_immediately",
            channel: "system",
            metadata: {
              new_step: immediateStep,
              previous_step: booking.host_report_step,
              reason: "smart_catch_up",
              t_pre_start: new Date(t_pre_start_ms).toISOString(),
              t_during_event: new Date(t_during_event_ms).toISOString(),
              t_post_event: new Date(t_post_event_ms).toISOString(),
            },
          });

          // CRITICAL: Sync to GHL immediately after changing host_report_step
          console.log(`Calling sync-to-ghl for immediate step change`);
          try {
            const syncResponse = await fetch(
              `${supabaseUrl}/functions/v1/sync-to-ghl`,
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "Authorization": `Bearer ${supabaseServiceKey}`,
                },
                body: JSON.stringify({ booking_id }),
              }
            );

            if (!syncResponse.ok) {
              const syncError = await syncResponse.text();
              console.error(`sync-to-ghl failed: ${syncError}`);
            } else {
              console.log(`sync-to-ghl completed successfully`);
            }
          } catch (syncErr) {
            console.error(`sync-to-ghl exception:`, syncErr);
          }

          responseData.immediate_step_set = true;
          responseData.host_report_step = immediateStep;
        }
      } else {
        console.log(`host_report_step already at '${immediateStep}' - no update needed`);
        responseData.immediate_step_set = false;
        responseData.host_report_step = immediateStep;
        responseData.reason = "already_at_step";
      }
    } else if (shouldClearHostReportStep(force_reschedule, plannedImmediateStep, booking.host_report_step)) {
      // Rescheduled to more than 30 days out: the step reached for the old
      // date no longer applies. Left in place, the pre_start job would find it
      // already set and skip the GHL update. reschedule-booking syncs to GHL
      // once all schedulers ran.
      const { error: clearError } = await supabase
        .from("bookings")
        .update({ host_report_step: null, updated_at: new Date().toISOString() })
        .eq("id", booking_id);

      if (clearError) {
        throw new Error(`Failed to clear host_report_step after reschedule: ${clearError.message}`);
      }

      const { error: clearEventError } = await supabase.from("booking_events").insert({
        booking_id: booking_id,
        event_type: "host_report_step_cleared",
        channel: "system",
        metadata: {
          previous_step: booking.host_report_step,
          reason: "rescheduled_beyond_30_days",
          t_pre_start: new Date(t_pre_start_ms).toISOString(),
        },
      });
      if (clearEventError) {
        console.error("Failed to log host_report_step_cleared:", clearEventError);
      }

      responseData.host_report_step_cleared = true;
      responseData.host_report_step = null;
    }

    // If force_reschedule, delete/cancel all pending host_report_* jobs first
    if (force_reschedule) {
      console.log("force_reschedule=true → cancelling all pending host_report_* jobs");
      const { data: cancelledJobs, error: cancelErr } = await supabase
        .from("scheduled_jobs")
        .update({ 
          status: "cancelled", 
          last_error: "force_reschedule",
          updated_at: new Date().toISOString() 
        })
        .eq("booking_id", booking_id)
        .in("job_type", ["host_report_pre_start", "host_report_during", "host_report_post", "one_hour_report"])
        .in("status", ["pending", "failed"])
        .select();

      if (cancelErr) {
        // The insert below skips the duplicate check under force_reschedule,
        // so continuing would leave two copies of every reminder.
        console.error("Error cancelling jobs for reschedule:", cancelErr);
        throw new Error(`Failed to cancel host report jobs for reschedule: ${cancelErr.message}`);
      }
      console.log(`Cancelled ${cancelledJobs?.length || 0} jobs for reschedule`);
      responseData.jobs_cancelled_for_reschedule = cancelledJobs?.length || 0;
    }

    // Create scheduled jobs (only if not already exist)
    if (jobsToCreate.length > 0) {
      // Check for existing pending jobs (skip check if force_reschedule since we just cancelled)
      let newJobs = jobsToCreate;
      
      if (!force_reschedule) {
        const { data: existingJobs } = await supabase
          .from("scheduled_jobs")
          .select("id, job_type")
          .eq("booking_id", booking_id)
          .in("job_type", jobsToCreate.map(j => j.job_type))
          .eq("status", "pending");

        const existingJobTypes = new Set(existingJobs?.map(j => j.job_type) || []);
        newJobs = jobsToCreate.filter(j => !existingJobTypes.has(j.job_type));
      }

      if (newJobs.length > 0) {
        const jobsToInsert = newJobs.map(j => ({
          job_type: j.job_type,
          booking_id: booking_id,
          run_at: j.run_at,
          status: "pending",
        }));

        const { error: insertError } = await supabase
          .from("scheduled_jobs")
          .insert(jobsToInsert);

        if (insertError) {
          console.error("Failed to create host report jobs:", insertError);
          // Under force_reschedule the previous jobs were already cancelled:
          // reporting success here would leave the booking with no reminders.
          if (force_reschedule) {
            throw new Error(`Failed to recreate host report jobs: ${insertError.message}`);
          }
        } else {
          console.log(`Created ${newJobs.length} host report jobs`);
          
          await supabase.from("booking_events").insert({
            booking_id: booking_id,
            event_type: "host_report_reminders_scheduled",
            channel: "system",
            metadata: {
              jobs_created: newJobs,
              event_start: eventStartOrlando.toISOString(),
              booking_type: booking.booking_type,
              orlando_timezone: ORLANDO_TZ,
            },
          });

          responseData.jobs_created = newJobs;
        }
      } else {
        console.log("All required jobs already exist - no new jobs created");
        responseData.jobs_created = [];
        responseData.jobs_reason = "already_exist";
      }
    }

    responseData.jobs_scheduled = jobsToCreate.length;

    return new Response(JSON.stringify(responseData), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  } catch (error: unknown) {
    console.error("Error in schedule-host-report-reminders:", error);
    const errorMessage = error instanceof Error ? error.message : "Internal server error";
    
    // Get booking info for alert if possible
    try {
      const body = { booking_id: alertBookingId };
      if (body.booking_id) {
        const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
        const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
        const supabase = createClient(supabaseUrl, supabaseServiceKey);
        
        const { data: booking } = await supabase
          .from("bookings")
          .select("reservation_number")
          .eq("id", body.booking_id)
          .single();
        
        if (booking) {
          const err = error instanceof Error ? error : new Error(errorMessage);
          await sendCriticalAlert("schedule-host-report-reminders", booking.reservation_number || body.booking_id, errorMessage, body.booking_id);
          await logCriticalError(supabase, body.booking_id, "schedule-host-report-reminders", err);
        }
      }
    } catch (alertErr) {
      console.error("Error sending failure alert:", alertErr);
    }
    
    return new Response(JSON.stringify({ error: errorMessage }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}));
