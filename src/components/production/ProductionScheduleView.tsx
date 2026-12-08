import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Loader2, Download, ExternalLink, Volume2, VolumeX, Lightbulb, Phone, StickyNote, Trash2 } from "lucide-react";
import {
  formatBytes,
  KIND_META,
  LIGHTING_META,
  momentTimeLabel,
  normalizeMoments,
  type LightingPreset,
  type MomentFile,
} from "@/lib/productionSchedule";
import { KIND_ICONS } from "./MomentCard";

export interface ProductionScheduleRow {
  booking_id: string;
  access_token: string;
  items: unknown;
  audio_needed: boolean | null;
  lighting_preset: string | null;
  lighting_notes: string | null;
  general_notes: string | null;
  contact_phone: string | null;
  status: "not_started" | "draft" | "submitted";
  submitted_at: string | null;
  request_last_sent_at: string | null;
  request_send_count: number;
  updated_at: string;
  /** Uploaded files were deleted after the event (production-media-purge). */
  media_purged_at?: string | null;
  media_purged_count?: number;
}

export function useProductionSchedule(bookingId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["production-schedule", bookingId],
    enabled: !!bookingId && enabled,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("production_schedules" as never)
        .select("*")
        .eq("booking_id", bookingId!)
        .maybeSingle();
      if (error) throw error;
      return (data as unknown as ProductionScheduleRow | null) ?? null;
    },
  });
}

function FileLink({ file }: { file: MomentFile }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    setBusy(true);
    setError(null);
    const { data, error } = await supabase.storage.from("production-media").createSignedUrl(file.path, 60 * 60, { download: file.name });
    setBusy(false);
    if (error || !data?.signedUrl) {
      setError("Could not open the file");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener");
  };
  return (
    <button
      type="button"
      onClick={open}
      className="flex w-full items-center gap-2 rounded-md border bg-background px-2.5 py-1.5 text-left text-sm hover:bg-muted"
    >
      {busy ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <Download className="h-4 w-4 shrink-0 text-muted-foreground" />}
      <span className="min-w-0 flex-1 truncate">{file.name}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{error ?? formatBytes(file.size)}</span>
    </button>
  );
}

/** A file that production-media-purge already deleted: name only, no download. */
function PurgedFile({ file }: { file: MomentFile }) {
  return (
    <div className="flex w-full items-center gap-2 rounded-md border border-dashed px-2.5 py-1.5 text-sm text-muted-foreground">
      <Trash2 className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate line-through">{file.name}</span>
      <span className="shrink-0 text-xs">Deleted after the event</span>
    </div>
  );
}

/** Read-only run of show for the office and the production technician. */
export default function ProductionScheduleView({ schedule }: { schedule: ProductionScheduleRow }) {
  const items = normalizeMoments(schedule.items);
  const lighting = schedule.lighting_preset as LightingPreset | null;
  const purged = !!schedule.media_purged_at;

  if (schedule.status === "not_started" && items.length === 0) {
    return <p className="text-sm text-muted-foreground">The guest hasn't started the schedule yet.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1">
          {schedule.audio_needed ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          {schedule.audio_needed === null ? "Sound: not answered" : schedule.audio_needed ? "Sound through speakers" : "No sound"}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1">
          <Lightbulb className="h-3.5 w-3.5" />
          Lighting: {lighting ? LIGHTING_META[lighting]?.label ?? lighting : "not answered"}
        </span>
        {schedule.contact_phone && (
          <a href={`tel:${schedule.contact_phone}`} className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 hover:bg-muted">
            <Phone className="h-3.5 w-3.5" /> {schedule.contact_phone}
          </a>
        )}
      </div>

      {purged && (
        <p className="flex items-center gap-2 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
          <Trash2 className="h-3.5 w-3.5 shrink-0" />
          Uploaded files were deleted automatically after the event
          {" "}({new Date(schedule.media_purged_at!).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}).
          Times, links and notes are kept.
        </p>
      )}

      {schedule.lighting_notes && (
        <p className="rounded-md bg-muted/60 px-3 py-2 text-sm">
          <span className="font-medium">Lighting notes: </span>
          {schedule.lighting_notes}
        </p>
      )}

      <ol className="space-y-3">
        {items.map((m, i) => {
          const Icon = KIND_ICONS[m.kind];
          return (
            <li key={m.id} className="rounded-lg border p-3">
              <div className="flex items-start gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-semibold">{m.title || "(no description)"}</span>
                    <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs">
                      <Icon className="h-3 w-3" /> {KIND_META[m.kind].label}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-primary">{momentTimeLabel(m)}</p>
                  {m.notes && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{m.notes}</p>}
                  {m.link && (
                    <a
                      href={m.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex max-w-full items-center gap-1 text-sm text-primary hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{m.link}</span>
                    </a>
                  )}
                  {m.files.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      {m.files.map((f) => (
                        purged ? <PurgedFile key={f.path} file={f} /> : <FileLink key={f.path} file={f} />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      {schedule.general_notes && (
        <div className="flex gap-2 rounded-md bg-muted/60 px-3 py-2 text-sm">
          <StickyNote className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <p className="whitespace-pre-wrap">{schedule.general_notes}</p>
        </div>
      )}
    </div>
  );
}
