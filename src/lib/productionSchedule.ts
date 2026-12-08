// Production Schedule (run of show) — shared types and pure helpers for the
// guest page (/production), the admin booking card and the staff view.
// Server rules live in production_schedule_save (migration
// 20261202140000_production_schedules.sql); keep the limits in step.

export type MomentKind = "video" | "slides" | "image" | "music" | "lighting" | "other";

export interface MomentFile {
  path: string;
  name: string;
  size: number;
  type: string;
}

export interface ScheduleMoment {
  id: string;
  kind: MomentKind;
  title: string;
  start_time: string | null; // "HH:MM" 24h
  end_time: string | null;
  duration_min: number | null;
  link: string | null;
  files: MomentFile[];
  notes: string;
}

export type LightingPreset = "normal" | "dimmed" | "spotlight" | "custom";

export interface ScheduleData {
  items: ScheduleMoment[];
  audio_needed: boolean | null;
  lighting_preset: LightingPreset | null;
  lighting_notes: string;
  general_notes: string;
  contact_phone: string;
}

export interface ScheduleBooking {
  reservation_number: string | null;
  full_name: string | null;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  event_type: string | null;
  package: string | null;
  package_start_time: string | null;
  package_end_time: string | null;
}

export interface SchedulePayload {
  token: string;
  booking: ScheduleBooking;
  schedule: ScheduleData & {
    status: "not_started" | "draft" | "submitted";
    submitted_at: string | null;
    updated_at: string | null;
  };
  edit_deadline: string;
  editable: boolean;
}

export const MAX_MOMENTS = 40;
export const MAX_FILES_PER_MOMENT = 10;
// 2 GB per file, same as PRODUCTION_MAX_FILE_BYTES (edge) and the bucket limit.
export const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;

export const KIND_META: Record<MomentKind, { label: string; hint: string; placeholder: string }> = {
  video: {
    label: "Video",
    hint: "A video on the screen (with or without sound)",
    placeholder: "e.g. Entrance video for the birthday girl",
  },
  slides: {
    label: "Slides",
    hint: "A presentation or slideshow",
    placeholder: "e.g. Slides during the welcome speech",
  },
  image: {
    label: "Photos",
    hint: "A photo, logo or photo loop",
    placeholder: "e.g. Photo loop during dinner",
  },
  music: {
    label: "Music",
    hint: "Songs or a playlist through the speakers",
    placeholder: "e.g. First dance song",
  },
  lighting: {
    label: "Lighting cue",
    hint: "A lighting change at a specific moment",
    placeholder: "e.g. Lights down for the cake",
  },
  other: {
    label: "Other",
    hint: "Anything else the technician should do",
    placeholder: "e.g. Microphone ready for toasts",
  },
};

export const LIGHTING_META: Record<LightingPreset, { label: string; hint: string }> = {
  normal: { label: "Normal", hint: "Regular room lighting" },
  dimmed: { label: "Dimmed", hint: "Low, party-style lighting" },
  spotlight: { label: "Spotlight", hint: "Light focused on the stage or a person" },
  custom: { label: "Custom", hint: "Describe it below" },
};

export const ACCEPTED_FILE_TYPES = [
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "video/x-m4v",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/heic",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.ms-powerpoint",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/mp4",
  "audio/x-m4a",
  "audio/aac",
];

/** Browsers report some types empty or differently; fall back to the extension. */
export function resolveFileType(file: { name: string; type: string }): string | null {
  const t = (file.type || "").toLowerCase();
  if (ACCEPTED_FILE_TYPES.includes(t)) return t;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const byExt: Record<string, string> = {
    mp4: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
    m4v: "video/x-m4v",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    heic: "image/heic",
    pdf: "application/pdf",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ppt: "application/vnd.ms-powerpoint",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    m4a: "audio/x-m4a",
    aac: "audio/aac",
  };
  return byExt[ext] ?? null;
}

export function newMoment(kind: MomentKind = "video"): ScheduleMoment {
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `m-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return { id, kind, title: "", start_time: null, end_time: null, duration_min: null, link: null, files: [], notes: "" };
}

const KINDS: MomentKind[] = ["video", "slides", "image", "music", "lighting", "other"];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Turns whatever came from the database into a well-formed moment list. */
export function normalizeMoments(raw: unknown): ScheduleMoment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => {
      const kind = KINDS.includes(r.kind as MomentKind) ? (r.kind as MomentKind) : "other";
      const files = Array.isArray(r.files)
        ? (r.files as unknown[])
            .filter((f): f is Record<string, unknown> => !!f && typeof f === "object" && typeof (f as { path?: unknown }).path === "string")
            .map((f) => ({
              path: String(f.path),
              name: String(f.name ?? "file"),
              size: Number(f.size ?? 0),
              type: String(f.type ?? ""),
            }))
        : [];
      return {
        id: typeof r.id === "string" && r.id ? r.id : newMoment().id,
        kind,
        title: typeof r.title === "string" ? r.title : "",
        start_time: typeof r.start_time === "string" && TIME_RE.test(r.start_time) ? r.start_time : null,
        end_time: typeof r.end_time === "string" && TIME_RE.test(r.end_time) ? r.end_time : null,
        duration_min: typeof r.duration_min === "number" && Number.isFinite(r.duration_min) ? r.duration_min : null,
        link: typeof r.link === "string" && r.link.trim() ? r.link.trim() : null,
        files,
        notes: typeof r.notes === "string" ? r.notes : "",
      };
    });
}

export function isValidLink(link: string): boolean {
  if (!/^https?:\/\//i.test(link.trim())) return false;
  try {
    new URL(link.trim());
    return true;
  } catch {
    return false;
  }
}

/** Problems the guest must fix before submitting (per moment index). */
export function momentProblems(m: ScheduleMoment): string[] {
  const out: string[] = [];
  if (!m.title.trim()) out.push("Add a short description.");
  if (m.link && !isValidLink(m.link)) out.push("The link must start with http:// or https://");
  if (m.title.length > 200) out.push("The description is too long (200 characters max).");
  if (m.notes.length > 4000) out.push("The notes are too long.");
  if (m.files.length > MAX_FILES_PER_MOMENT) out.push(`Up to ${MAX_FILES_PER_MOMENT} files per moment.`);
  return out;
}

export function scheduleProblems(data: ScheduleData): string[] {
  const out: string[] = [];
  if (data.items.length === 0) out.push("Add at least one moment.");
  if (data.items.length > MAX_MOMENTS) out.push(`Up to ${MAX_MOMENTS} moments.`);
  data.items.forEach((m, i) => {
    for (const p of momentProblems(m)) out.push(`Moment ${i + 1}: ${p}`);
  });
  if (data.audio_needed === null) out.push("Tell us if you need audio through the venue speakers.");
  if (data.lighting_preset === "custom" && !data.lighting_notes.trim()) out.push("Describe the custom lighting you want.");
  return out;
}

/** What goes to production_schedule_save. */
export function toSavePayload(data: ScheduleData): Record<string, unknown> {
  return {
    items: data.items.map((m) => ({
      id: m.id,
      kind: m.kind,
      title: m.title.trim(),
      start_time: m.start_time || null,
      end_time: m.end_time || null,
      duration_min: m.duration_min ?? null,
      link: m.link?.trim() || null,
      files: m.files,
      notes: m.notes.trim(),
    })),
    audio_needed: data.audio_needed,
    lighting_preset: data.lighting_preset,
    lighting_notes: data.lighting_notes,
    general_notes: data.general_notes,
    contact_phone: data.contact_phone,
  };
}

export function moveMoment(items: ScheduleMoment[], index: number, dir: -1 | 1): ScheduleMoment[] {
  const target = index + dir;
  if (target < 0 || target >= items.length) return items;
  const next = items.slice();
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** Sorts by start time; moments without a time keep their place at the end. */
export function sortByTime(items: ScheduleMoment[]): ScheduleMoment[] {
  const timed = items.filter((m) => m.start_time);
  const untimed = items.filter((m) => !m.start_time);
  timed.sort((a, b) => (a.start_time! < b.start_time! ? -1 : a.start_time! > b.start_time! ? 1 : 0));
  return [...timed, ...untimed];
}

/** "18:30" or "18:30:00" -> "6:30 PM" */
export function formatClock(time: string | null | undefined): string | null {
  if (!time) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!m) return null;
  const h = Number(m[1]);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${h >= 12 ? "PM" : "AM"}`;
}

export function momentTimeLabel(m: Pick<ScheduleMoment, "start_time" | "end_time" | "duration_min">): string {
  const s = formatClock(m.start_time);
  const e = formatClock(m.end_time);
  const range = s && e ? `${s} – ${e}` : s ? s : e ? `until ${e}` : "Any time";
  return m.duration_min ? `${range} · ${m.duration_min} min` : range;
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export const PACKAGE_LABELS: Record<string, string> = {
  basic: "Basic Production",
  led: "LED Production",
  workshop: "Workshop Production",
};

/** Guest-facing message for the RPC error codes. */
export function scheduleErrorMessage(raw: string | null | undefined): string {
  const msg = raw || "";
  if (msg.includes("reservation_not_found"))
    return "We couldn't find a reservation with that information. Please double-check and try again.";
  if (msg.includes("no_production_package"))
    return "This reservation doesn't include a production package. If you'd like to add one, please contact us.";
  if (msg.includes("reservation_inactive")) return "This reservation is no longer active. Please contact us if this looks wrong.";
  if (msg.includes("event_passed")) return "This event has already taken place.";
  if (msg.includes("editing_closed"))
    return "Editing is closed (24 hours before your event). Please call or text us for last-minute changes.";
  if (msg.includes("invalid_schedule:empty")) return "Add at least one moment before submitting.";
  if (msg.includes("invalid_schedule:link")) return "One of the links isn't valid. Links must start with http:// or https://";
  if (msg.includes("invalid_schedule:file")) return "One of the files didn't finish uploading. Please remove it and upload it again.";
  if (msg.includes("invalid_schedule")) return "Something in the schedule isn't valid. Please review it and try again.";
  if (msg.includes("lookup_required")) return "Please enter your reservation number or email address.";
  return "Something went wrong. Please try again in a moment.";
}

export type ScheduleStatusTone = "none" | "sent" | "draft" | "submitted";

/** Admin/staff badge for the booking card. */
export function scheduleStatusLabel(input: {
  status?: string | null;
  request_last_sent_at?: string | null;
}): { label: string; tone: ScheduleStatusTone } {
  if (input.status === "submitted") return { label: "Submitted", tone: "submitted" };
  if (input.status === "draft") return { label: "In progress (draft)", tone: "draft" };
  if (input.request_last_sent_at) return { label: "Email sent, not started", tone: "sent" };
  return { label: "Not sent yet", tone: "none" };
}

/** Server rule: send-production-schedule-request, PRODUCER_REMINDER_COOLDOWN_HOURS. */
export const PRODUCER_REMINDER_COOLDOWN_HOURS = 12;

export function formatScheduleTime(iso: string) {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Producer "Remind client" button: reason it is disabled right now, or null when it can be sent. */
export function reminderBlockedReason(
  schedule: { status?: string | null; request_last_sent_at?: string | null } | null | undefined,
  now: Date = new Date(),
): string | null {
  const last = schedule?.request_last_sent_at ? Date.parse(schedule.request_last_sent_at) : NaN;
  if (Number.isFinite(last) && now.getTime() - last < PRODUCER_REMINDER_COOLDOWN_HOURS * 3_600_000) {
    return `Sent ${formatScheduleTime(schedule!.request_last_sent_at!)}. You can send another one ${PRODUCER_REMINDER_COOLDOWN_HOURS} hours after that.`;
  }
  return null;
}

