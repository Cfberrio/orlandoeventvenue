// Deletes Production Schedule uploads after the event (ClickUp 1dfqjx6x6e5,
// Luis 2026-12-08: "we don't need to keep any of this content").
//
//   { "mode": "sweep" }                          pg_cron, daily 10:15 UTC.
//       Every registered file of a booking whose event ended at least
//       PRODUCTION_PURGE_GRACE_HOURS ago (production_media_purge_candidates).
//   { "booking_id": "<uuid>", "force": true }   service role / internal only.
//       Every file of one booking, whatever the date (test cleanup, office
//       request). Never exposed to admins or guests.
//
// Per batch: Storage API remove() first, then production_media_mark_purged()
// drops the registry rows and stamps production_schedules.media_purged_at.
// A Storage error leaves the rows in place, so the next run retries. Removing
// a path that is already gone is not an error, so a rerun or two overlapping
// runs are harmless; mark_purged counts only rows it actually deleted.
// Afterwards the booking folder is listed and leftovers with no registry row
// are removed too.
//
// Public at the gateway (verify_jwt = false): authorizeInternalCaller is the gate.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { withBuild } from "../_shared/build-info.ts";
import { authorizeInternalCaller, callerRefusal } from "../_shared/caller-auth.ts";
import {
  PRODUCTION_PURGE_BATCH,
  PRODUCTION_PURGE_GRACE_HOURS,
  purgeBatches,
  type PurgeCandidate,
} from "../_shared/production-schedule.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-sync-secret",
};

const BUCKET = "production-media";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// deno-lint-ignore no-explicit-any
type Client = any;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

interface BookingResult {
  booking_id: string;
  files: number;
  bytes: number;
  leftovers: number;
  errors: string[];
}

/** Objects still in the booking folder after the registered files are gone. */
async function removeLeftovers(supabase: Client, bookingId: string): Promise<{ removed: number; error?: string }> {
  const folder = `bookings/${bookingId}`;
  const { data, error } = await supabase.storage.from(BUCKET).list(folder, { limit: 1000 });
  if (error) return { removed: 0, error: `list failed: ${error.message}` };
  const paths = (data ?? [])
    // deno-lint-ignore no-explicit-any
    .filter((o: any) => o && typeof o.name === "string" && o.id)
    // deno-lint-ignore no-explicit-any
    .map((o: any) => `${folder}/${o.name}`);
  if (paths.length === 0) return { removed: 0 };
  let removed = 0;
  for (let i = 0; i < paths.length; i += PRODUCTION_PURGE_BATCH) {
    const chunk = paths.slice(i, i + PRODUCTION_PURGE_BATCH);
    const { error: removeError } = await supabase.storage.from(BUCKET).remove(chunk);
    if (removeError) return { removed, error: `leftover remove failed: ${removeError.message}` };
    removed += chunk.length;
  }
  return { removed };
}

async function purge(supabase: Client, rows: PurgeCandidate[]): Promise<BookingResult[]> {
  const results = new Map<string, BookingResult>();
  const get = (id: string) => {
    let r = results.get(id);
    if (!r) {
      r = { booking_id: id, files: 0, bytes: 0, leftovers: 0, errors: [] };
      results.set(id, r);
    }
    return r;
  };

  for (const batch of purgeBatches(rows)) {
    const r = get(batch.booking_id);
    const { error: removeError } = await supabase.storage.from(BUCKET).remove(batch.paths);
    if (removeError) {
      r.errors.push(`storage remove failed: ${removeError.message}`);
      continue;
    }
    const { data: marked, error: markError } = await supabase.rpc("production_media_mark_purged", {
      p_booking_id: batch.booking_id,
      p_paths: batch.paths,
    });
    if (markError) {
      // Files are gone but the rows stay; the next run removes nothing new and
      // marks them then.
      r.errors.push(`mark purged failed: ${markError.message}`);
      continue;
    }
    if ((marked as number) > 0) {
      r.files += marked as number;
      r.bytes += batch.bytes;
    }
  }

  for (const r of results.values()) {
    if (r.errors.length === 0) {
      const left = await removeLeftovers(supabase, r.booking_id);
      r.leftovers = left.removed;
      if (left.error) r.errors.push(left.error);
    }
    if (r.files > 0) {
      const { error: logError } = await supabase.from("booking_events").insert({
        booking_id: r.booking_id,
        event_type: "production_media_purged",
        channel: "system",
        metadata: { files: r.files, bytes: r.bytes, leftovers: r.leftovers },
      });
      if (logError) console.error(`booking_events insert failed for ${r.booking_id}:`, logError);
    }
  }
  return [...results.values()];
}

serve(withBuild(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // Cron (internal secret) or another function (service role). No admins:
  // deleting files is not a dashboard action.
  const auth = await authorizeInternalCaller(req, supabase, { allowAdmin: false });
  if (!auth.ok) return callerRefusal(auth, corsHeaders);

  let body: { mode?: string; booking_id?: string; force?: boolean } = {};
  try {
    body = await req.json();
  } catch (_e) {
    body = {};
  }

  try {
    let rows: PurgeCandidate[];
    if (body.booking_id) {
      if (!UUID_RE.test(body.booking_id) || body.force !== true) {
        return json({ ok: false, error: "booking_id needs a uuid and force=true" }, 400);
      }
      const { data, error } = await supabase
        .from("production_media")
        .select("booking_id, path, size_bytes")
        .eq("booking_id", body.booking_id);
      if (error) throw new Error(`Could not list the booking files: ${error.message}`);
      rows = (data ?? []) as PurgeCandidate[];
      if (rows.length === 0) {
        // Nothing registered: still clear any leftover objects in the folder.
        const left = await removeLeftovers(supabase, body.booking_id);
        return json({ ok: !left.error, candidates: 0, leftovers: left.removed, error: left.error });
      }
    } else if (body.mode === "sweep") {
      const { data, error } = await supabase.rpc("production_media_purge_candidates", {
        p_grace: `${PRODUCTION_PURGE_GRACE_HOURS} hours`,
        p_limit: 1000,
      });
      if (error) throw new Error(`Could not list purge candidates: ${error.message}`);
      rows = (data ?? []) as PurgeCandidate[];
    } else {
      return json({ ok: false, error: "mode=sweep or booking_id+force required" }, 400);
    }

    const results = await purge(supabase, rows);
    const files = results.reduce((n, r) => n + r.files, 0);
    const bytes = results.reduce((n, r) => n + r.bytes, 0);
    const failed = results.filter((r) => r.errors.length > 0);
    console.log(
      `production media purge (${auth.via}): ${rows.length} candidates, ${results.length} bookings, ` +
        `${files} files / ${bytes} bytes deleted, ${failed.length} with errors`,
    );
    for (const f of failed) console.error(`purge errors for ${f.booking_id}:`, f.errors.join("; "));
    return json(
      { ok: failed.length === 0, candidates: rows.length, bookings: results.length, files, bytes, results },
      failed.length === 0 ? 200 : 500,
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("production-media-purge error:", message);
    return json({ ok: false, error: message }, 500);
  }
}));
