import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { likeLiteral } from "../_shared/like-literal.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { authorizeInternalCaller, callerRefusal } from "../_shared/caller-auth.ts";
import { findStopReason, followUpRange } from "../_shared/plan50-sequence.ts";
import { isWithinSendWindow } from "../_shared/send-window.ts";

import { withBuild } from "../_shared/build-info.ts";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Sends the PLAN50 follow-up email (E03). The full sequence, its timing and its
// stop rules are in _shared/plan50-sequence.ts. Email 2 is retired (Luis,
// 2026-12-22); its column stays for the leads that got it.
const MAX_LEADS_PER_RUN = 50;
// process-scheduled-jobs waits for this function, so a slow GHL must not hold
// it. Leads not reached are picked up by the next run, 15 minutes later.
const RUN_BUDGET_MS = 60_000;
// OEV sub-account. GHL_LOCATION_ID wins when set.
const DEFAULT_LOCATION_ID = "fSCCE6NpjF7cR5GgzIA0";

function ghlTokens(): string[] {
  const tokens = ["GHL_CONVERSATIONS_TOKEN", "GHL_PRIVATE_INTEGRATION_TOKEN", "GHL_PRIVATE_API_KEY"]
    .map((key) => (Deno.env.get(key) ?? "").trim())
    .filter(Boolean);
  return [...new Set(tokens)];
}

// Second pass X2-19 (ClickUp 86e40ach2): the send is claimed per lead inside
// send-discount-email (UPDATE popup_leads SET email_N_sent_at = now() WHERE
// email_N_sent_at IS NULL RETURNING), so two overlapping runs can never send
// the same email twice. The coupon and recipient come from the lead row there.

/** Case-insensitive: has this address booked (any booking not cancelled)? */
async function hasBooked(supabase: any, email: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("bookings")
    .select("id")
    .ilike("email", likeLiteral(email.trim()))
    .neq("status", "cancelled")
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

/** Has this address written to the venue's Gmail since signing up? */
async function hasEmailedUs(supabase: any, email: string, since: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("gmail_draft_log")
    .select("id")
    .ilike("from_email", likeLiteral(email.trim()))
    .gte("created_at", since)
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

async function sendFollowUp(
  supabaseUrl: string,
  serviceKey: string,
  leadId: string,
): Promise<{ sent: boolean; skipped: boolean; error?: string }> {
  const response = await fetch(`${supabaseUrl}/functions/v1/send-discount-email`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${serviceKey}`,
    },
    body: JSON.stringify({ lead_id: leadId, email_number: 3 }),
  });
  const text = await response.text();
  if (!response.ok) return { sent: false, skipped: false, error: text.slice(0, 300) };
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text);
  } catch (_e) {
    body = {};
  }
  return { sent: body.skipped !== true, skipped: body.skipped === true };
}

serve(withBuild(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    console.log("Processing discount drip emails...");

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Only process-scheduled-jobs (service role), the database or an admin.
    const caller = await authorizeInternalCaller(req, supabase);
    if (!caller.ok) return callerRefusal(caller, corsHeaders);

    const now = new Date();
    const results = { email3_sent: 0, skipped: 0, stopped: 0, converted: 0, errors: 0 };

    // Send window (ClickUp 1dfqjx71bpc): Email 3 goes out only
    // between 9 AM and 7 PM Orlando time. Outside it nothing is claimed, so a
    // due email simply waits for the first run after 9 AM (the cron runs every
    // 15 minutes). Email 1 is not touched here: it answers the lead's own
    // request and goes out on submit.
    if (!isWithinSendWindow(now)) {
      console.log("Discount drip: outside the 9 AM-7 PM Orlando send window, nothing sent");
      return new Response(
        JSON.stringify({ success: true, outside_send_window: true, ...results }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Email 3: 48 hours after Email 1 went out.
    const range = followUpRange(now);
    const { data: email3Leads, error: email3Error } = await supabase
      .from("popup_leads")
      .select("id, email, phone, created_at")
      .eq("is_converted", false)
      .is("unsubscribed_at", null)
      .is("email_3_sent_at", null)
      .gte("email_1_sent_at", range.from)
      .lte("email_1_sent_at", range.to)
      .order("email_1_sent_at", { ascending: true })
      .limit(MAX_LEADS_PER_RUN);

    if (email3Error) {
      console.error("Error fetching email 3 candidates:", email3Error);
      results.errors++;
    }

    if (email3Leads && email3Leads.length > 0) {
      console.log(`Found ${email3Leads.length} leads needing Email 3`);

      const ghl = {
        tokens: ghlTokens(),
        locationId: (Deno.env.get("GHL_LOCATION_ID") ?? "").trim() || DEFAULT_LOCATION_ID,
        fetchFn: fetch,
      };

      for (const lead of email3Leads) {
        if (Date.now() - now.getTime() > RUN_BUDGET_MS) {
          console.warn("Discount drip: time budget used, the rest waits for the next run");
          break;
        }
        try {
          // Check conversion (case-insensitive): has this address booked?
          if (await hasBooked(supabase, String(lead.email ?? ""))) {
            console.log(`Lead ${lead.id} has booked - marking as converted`);
            const { error: convError } = await supabase
              .from("popup_leads")
              .update({ is_converted: true })
              .eq("id", lead.id);
            if (convError) {
              console.error(`Could not mark lead ${lead.id} converted:`, convError);
              results.errors++;
            } else {
              results.converted++;
            }
            continue;
          }

          // Replied, booked a tour or opted out: the sequence is over. A read
          // error throws, so the email is held and checked again next run.
          const stop = (await hasEmailedUs(supabase, String(lead.email ?? ""), lead.created_at))
            ? "replied"
            : await findStopReason(ghl, lead);
          if (stop) {
            console.log(`Lead ${lead.id}: no follow-up email (${stop})`);
            results.stopped++;
            continue;
          }

          // Send Email 3 (send-discount-email claims it atomically)
          const outcome = await sendFollowUp(supabaseUrl, supabaseServiceKey, lead.id);
          if (outcome.sent) {
            console.log(`Email 3 sent for lead ${lead.id}`);
            results.email3_sent++;
          } else if (outcome.skipped) {
            results.skipped++;
          } else {
            console.error(`Failed to send Email 3 for lead ${lead.id}:`, outcome.error);
            results.errors++;
          }
        } catch (leadError) {
          console.error(`Error processing Email 3 for lead ${lead.id}:`, leadError);
          results.errors++;
        }
      }
    } else {
      console.log("No leads needing Email 3");
    }

    console.log(`Discount drip complete. Email3: ${results.email3_sent}, Stopped: ${results.stopped}, Converted: ${results.converted}, Errors: ${results.errors}`);

    return new Response(
      JSON.stringify({ success: true, ...results }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: unknown) {
    console.error("Error in process-discount-drip:", error);
    const errorMessage = error instanceof Error ? error.message : "Internal server error";
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}));
