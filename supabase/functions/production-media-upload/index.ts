// Signed upload URL for the Production Schedule page (/production).
//
// The guest has no session; the schedule access token is the credential.
// Steps:
//   1. token -> booking; the booking must be active, have a production
//      package and still be editable (24 hours before the event);
//   2. type / size / per-booking file count are checked;
//   3. the path is registered in production_media BEFORE the URL is handed
//      out, so production_schedule_save only accepts registered paths;
//   4. a signed upload URL (2 hours) is returned. The browser PUTs the file
//      straight to Storage: 500 MB files never pass through this function.
//
// Public at the gateway (verify_jwt = false): the token check is the gate.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { withBuild } from "../_shared/build-info.ts";
import { safeFileName, uploadRefusal } from "../_shared/production-schedule.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const BUCKET = "production-media";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MESSAGES: Record<string, string> = {
  unsupported_type: "That file type isn't supported. Use MP4/MOV video, PDF or PowerPoint slides, PNG/JPG images, or MP3/WAV audio.",
  empty_file: "That file looks empty. Please try another one.",
  file_too_large: "That file is over 500 MB. Please compress it, or paste a YouTube or Google Drive link instead.",
  too_many_files: "You've reached the upload limit for this event. Paste links for anything else, or contact us.",
  quota_exceeded: "You've reached the 5 GB upload limit for this event. Paste YouTube or Google Drive links for anything else.",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(withBuild(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let body: { token?: string; file_name?: string; content_type?: string; size?: number };
  try {
    body = await req.json();
  } catch (_e) {
    return json({ error: "Invalid request." }, 400);
  }

  const token = (body.token ?? "").trim();
  if (!UUID_RE.test(token)) return json({ error: "Your session expired. Please reload the page." }, 401);

  const contentType = (body.content_type ?? "").trim().toLowerCase();
  const size = Number(body.size);
  const fileName = (body.file_name ?? "").toString().slice(0, 200);

  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const { data: schedule, error: scheduleError } = await supabase
      .from("production_schedules")
      .select("booking_id, bookings!inner(id, status, lifecycle_status)")
      .eq("access_token", token)
      .maybeSingle();
    if (scheduleError) throw new Error(`schedule lookup failed: ${scheduleError.message}`);
    if (!schedule) return json({ error: "Your session expired. Please reload the page." }, 401);

    // deno-lint-ignore no-explicit-any
    const booking = (schedule as any).bookings;
    const { data: pkg, error: pkgError } = await supabase.rpc("_booking_production_package", {
      p_booking_id: schedule.booking_id,
    });
    if (pkgError) throw new Error(`package lookup failed: ${pkgError.message}`);
    if (
      !booking ||
      (pkg as { package?: string } | null)?.package === "none" ||
      booking.status === "cancelled" ||
      booking.status === "declined" ||
      booking.lifecycle_status === "cancelled"
    ) {
      return json({ error: "This reservation is no longer active." }, 403);
    }

    const { data: deadline, error: deadlineError } = await supabase.rpc("_production_edit_deadline", {
      p_booking_id: schedule.booking_id,
    });
    if (deadlineError) throw new Error(`deadline lookup failed: ${deadlineError.message}`);
    if (!deadline || Date.now() >= Date.parse(deadline as string)) {
      return json({ error: "Editing is closed (24 hours before your event). Please call or text us for changes." }, 403);
    }

    // Cheap pre-checks; the quota itself is taken atomically below.
    const refusal = uploadRefusal({ contentType, size, existingFiles: 0 });
    if (refusal) return json({ error: MESSAGES[refusal], code: refusal }, refusal === "file_too_large" ? 413 : 400);

    const path = `bookings/${schedule.booking_id}/${crypto.randomUUID()}-${safeFileName(fileName)}`;
    const { error: claimError } = await supabase.rpc("claim_production_media_slot", {
      p_token: token,
      p_path: path,
      p_file_name: fileName || safeFileName(fileName),
      p_content_type: contentType,
      p_size: size,
    });
    if (claimError) {
      const m = claimError.message || "";
      if (m.includes("too_many_files")) return json({ error: MESSAGES.too_many_files, code: "too_many_files" }, 400);
      if (m.includes("quota_exceeded")) return json({ error: MESSAGES.quota_exceeded, code: "quota_exceeded" }, 400);
      if (m.includes("editing_closed")) return json({ error: "Editing is closed (24 hours before your event). Please call or text us for changes." }, 403);
      if (m.includes("reservation_inactive")) return json({ error: "This reservation is no longer active." }, 403);
      if (m.includes("reservation_not_found")) return json({ error: "Your session expired. Please reload the page." }, 401);
      throw new Error(`slot claim failed: ${m}`);
    }

    const { data: signed, error: signError } = await supabase.storage.from(BUCKET).createSignedUploadUrl(path);
    if (signError || !signed) {
      const { error: cleanupError } = await supabase.from("production_media").delete().eq("path", path);
      if (cleanupError) console.error("registry cleanup failed:", cleanupError);
      throw new Error(`signed upload url failed: ${signError?.message}`);
    }

    return json({
      ok: true,
      path,
      signed_url: signed.signedUrl,
      upload_token: signed.token,
      file: { path, name: fileName, size, type: contentType },
    });
  } catch (e) {
    console.error("production-media-upload error:", e instanceof Error ? e.message : e);
    return json({ error: "We couldn't start the upload. Please try again." }, 500);
  }
}));
