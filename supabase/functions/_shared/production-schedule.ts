// Production Schedule request email: who gets it and what it says.
// Pure module (no Deno / supabase imports) so the edge vitest suite can load it.
//
// Rules (Cristian 2026-12-02):
//   * automatic: bookings with a production package, fully paid, event within
//     the next 7 days, schedule not yet submitted, once per booking;
//   * manual (office "Resend" button): any active production booking, any
//     number of times;
//   * never after the editing deadline (24 hours before the event starts):
//     the page would be read-only;
//   * producer "Remind client" button (Luis 2026-12-07): the producer assigned
//     to the booking can send the same email from the staff portal, at most
//     once every PRODUCER_REMINDER_COOLDOWN_HOURS so the guest is not spammed.

import {
  BRAND,
  displayTitle,
  emailShell,
  escapeHtml,
  gap,
  heroModule,
  numberedList,
  para,
  primaryButton,
  referenceModule,
  signature,
  stepsRow,
  textModule,
} from "./email-layout.ts";

export const PRODUCTION_PAGE_URL = "https://orlandoeventvenue.org/production";
export const PRODUCTION_REQUEST_KIND = "production_schedule_request";
export const PRODUCTION_REQUEST_DAYS_BEFORE = 7;
export const PRODUCER_REMINDER_COOLDOWN_HOURS = 12;

/** Same mapping as public._staff_role_key / src/lib/staffingRoles.ts roleKeyOf. */
export function staffRoleKey(role: string | null | undefined, type: string | null | undefined): string {
  const r = role ?? "";
  const t = type ?? "";
  if (t === "bar_service" || r === "Bar Vendor" || r === "Bartender") return "bartender";
  if (r === "Custodial" || r === "cleaner" || t === "cleaning") return "cleaning";
  if (r === "Production" || t === "production") return "production";
  if (r === "Assistant") return "assistant";
  return r.toLowerCase();
}

export interface AssignmentLike {
  assignment_role: string | null;
  assignment_type: string | null;
  status: string | null;
  response_status: string | null;
}

/** A live Production assignment (same rule as staff_set_production_review). */
export function isProducerAssignment(a: AssignmentLike): boolean {
  return (
    staffRoleKey(a.assignment_role, a.assignment_type) === "production" &&
    (a.status ?? "assigned") !== "cancelled" &&
    a.response_status !== "rejected"
  );
}

export const PACKAGE_LABELS: Record<string, string> = {
  basic: "Basic Production",
  led: "LED Production",
  workshop: "Workshop Production",
};

export function productionScheduleUrl(token: string): string {
  return `${PRODUCTION_PAGE_URL}?t=${encodeURIComponent(token)}`;
}

/** Calendar date (YYYY-MM-DD) in Orlando for a given instant. */
export function orlandoDate(now: Date): string {
  return now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

/** Whole days from Orlando "today" to the event date (0 = event is today). */
export function daysUntilEvent(eventDate: string, now: Date): number {
  const today = Date.parse(`${orlandoDate(now)}T00:00:00Z`);
  const event = Date.parse(`${eventDate}T00:00:00Z`);
  return Math.round((event - today) / 86_400_000);
}

export interface ProductionRequestInput {
  mode: "auto" | "manual";
  status: string | null;
  lifecycle_status: string | null;
  package: string | null;
  payment_status: string | null;
  email: string | null;
  event_date: string;
  /** Any add-on invoice still waiting for payment. */
  addonInvoicePending: boolean;
  scheduleStatus: string | null;
  /** ISO instant; guests can edit until then. */
  editDeadline: string | null;
  now: Date;
}

/** Null = send. Otherwise the reason it is skipped (logged on the booking). */
export function productionRequestSkipReason(i: ProductionRequestInput): string | null {
  if (i.status === "cancelled" || i.status === "declined" || i.lifecycle_status === "cancelled") {
    return "booking_inactive";
  }
  if (!i.package || i.package === "none") return "no_production_package";
  if (!i.email || !i.email.trim()) return "no_email";
  if (!i.editDeadline || i.now.getTime() >= Date.parse(i.editDeadline)) return "editing_closed";
  if (i.mode === "manual") return null;

  if (i.payment_status !== "fully_paid") return "not_fully_paid";
  if (i.addonInvoicePending) return "addon_invoice_pending";
  if (i.scheduleStatus === "submitted") return "already_submitted";
  const days = daysUntilEvent(i.event_date, i.now);
  if (days > PRODUCTION_REQUEST_DAYS_BEFORE) return "too_early";
  if (days < 0) return "event_passed";
  return null;
}

/** "Saturday, December 12, 2026" */
export function formatEventDate(eventDate: string): string {
  return new Date(`${eventDate}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/** "18:30:00" -> "6:30 PM" */
export function formatClock(time: string | null | undefined): string | null {
  if (!time) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!m) return null;
  const h = Number(m[1]);
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${suffix}`;
}

/** "Friday, Dec 11 at 6:30 PM" in Orlando time. */
export function formatDeadline(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "short",
    day: "numeric",
  });
  const time = d.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
  return `${day} at ${time}`;
}

export interface ProductionEmailInput {
  fullName: string | null;
  reservationNumber: string | null;
  eventDate: string;
  startTime: string | null;
  endTime: string | null;
  packageName: string | null;
  url: string;
  editDeadline: string;
}

export const PRODUCTION_EMAIL_SUBJECT = "Your Event Is Almost Here: Plan What Plays on the Screen";

export function buildProductionRequestEmail(i: ProductionEmailInput): { subject: string; html: string } {
  const firstName = escapeHtml((i.fullName || "").trim().split(/\s+/)[0] || "there");
  const deadline = escapeHtml(formatDeadline(i.editDeadline));
  const start = formatClock(i.startTime);
  const end = formatClock(i.endTime);
  const timeLabel = start && end ? `${start} – ${end}` : start || "See your booking";
  const pkg = PACKAGE_LABELS[i.packageName || ""] || "Production";

  const body =
    heroModule({
      eyebrow: "Production Schedule",
      display: displayTitle("Let's plan your show", { size: 34 }),
      lede: `Tell our production technician what to show on the screen, what to play and when. It takes about 10 minutes.`,
      cta: primaryButton("Plan My Schedule", i.url),
    }) +
    gap() +
    stepsRow([
      { icon: "🎬", label: "Add moments", detail: "Each video, slideshow, song or lighting cue" },
      { icon: "📤", label: "Upload or link", detail: "Upload files or paste a YouTube or Drive link" },
      { icon: "✅", label: "Submit", detail: "We test everything before your event" },
    ]) +
    gap() +
    textModule(
      `<p style="margin:0;font-size:16px;font-family:Arial,Helvetica,sans-serif;color:${BRAND.text};">Hi <strong>${firstName}</strong>,</p>` +
        para(
          `Your event at Orlando Event Venue is coming up, and your ${escapeHtml(pkg)} package is ready. To make sure every video, slide and song runs at the right moment, please fill out your Production Schedule.`,
        ) +
        para(`A few tips so everything looks great on our screen:`) +
        numberedList([
          `Use horizontal (16:9) content. 1920×1080 looks best.`,
          `Videos in MP4, slides in PDF or PowerPoint, photos in PNG or JPG.`,
          `Playing music? List the songs and tell us if you need clean versions.`,
        ]) +
        para(
          `You can save as you go and make changes until <strong>${deadline}</strong> (24 hours before your event). After that, call or text us for last-minute changes.`,
        ) +
        para(
          `If the button doesn't work, go to <a href="${PRODUCTION_PAGE_URL}" style="color:${BRAND.accent};text-decoration:none;font-weight:bold;">orlandoeventvenue.org/production</a> and enter your reservation number.`,
        ) +
        signature({ phone: true }),
    ) +
    gap() +
    referenceModule([
      ["Reservation Number", escapeHtml(i.reservationNumber || "")],
      ["Event Date", formatEventDate(i.eventDate)],
      ["Event Time", timeLabel],
      ["Production Package", escapeHtml(pkg)],
    ]);

  const html = emailShell({
    title: PRODUCTION_EMAIL_SUBJECT,
    preview: "Upload your videos, slides and music in one place. About 10 minutes.",
    greeting: `${firstName}, your event is almost here!`,
    chip: { label: "Plan My Schedule", url: i.url },
    body,
  });
  return { subject: PRODUCTION_EMAIL_SUBJECT, html };
}

// ---------------------------------------------------------------------------
// Upload rules (shared with the page through src/lib/productionSchedule.ts)
// ---------------------------------------------------------------------------
// Luis 2026-12-08 "as high as we can hold", Cristian chose 2 GB: Lovable
// Cloud's project-wide upload limit defaults to 2 GB and the browser sends the
// file in one request with no resume. Per booking: 60 files, 10 GB
// (claim_production_media_slot). Keep in step with src/lib/productionSchedule.ts
// and the production-media bucket limit.
export const PRODUCTION_MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
export const PRODUCTION_MAX_FILES_PER_BOOKING = 60;
export const PRODUCTION_MAX_BOOKING_BYTES = 10 * 1024 * 1024 * 1024;

export const PRODUCTION_ALLOWED_TYPES: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-m4v": "m4v",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.ms-powerpoint": "ppt",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
};

/** Safe storage file name: keeps letters, digits, dot, dash, underscore. */
export function safeFileName(name: string): string {
  const base = (name || "file").split(/[\\/]/).pop() || "file";
  const cleaned = base.normalize("NFKD").replace(/[^\w.-]+/g, "_").replace(/_+/g, "_").replace(/^[._]+/, "");
  return (cleaned || "file").slice(-100);
}

export function uploadRefusal(input: { contentType: string; size: number; existingFiles: number }): string | null {
  if (!PRODUCTION_ALLOWED_TYPES[input.contentType]) return "unsupported_type";
  if (!Number.isFinite(input.size) || input.size <= 0) return "empty_file";
  if (input.size > PRODUCTION_MAX_FILE_BYTES) return "file_too_large";
  if (input.existingFiles >= PRODUCTION_MAX_FILES_PER_BOOKING) return "too_many_files";
  return null;
}

// ---------------------------------------------------------------------------
// Purge after the event (Luis 2026-12-08: "we don't need to keep any of this
// content"). production-media-purge deletes every uploaded file of a booking
// PRODUCTION_PURGE_GRACE_HOURS after its event ends; the daily cron runs at
// 10:15 UTC, so in practice files go the morning after the event.
// ---------------------------------------------------------------------------
export const PRODUCTION_PURGE_GRACE_HOURS = 4;
/** Storage API remove() takes a list; keep each call small. */
export const PRODUCTION_PURGE_BATCH = 100;

export interface PurgeCandidate {
  booking_id: string;
  path: string;
  size_bytes: number | string | null;
}

export interface PurgeBatch {
  booking_id: string;
  paths: string[];
  bytes: number;
}

/** Groups candidate rows by booking and splits them into Storage-sized batches. */
export function purgeBatches(rows: PurgeCandidate[], batchSize = PRODUCTION_PURGE_BATCH): PurgeBatch[] {
  const size = Math.max(1, Math.floor(batchSize));
  const byBooking = new Map<string, PurgeCandidate[]>();
  for (const r of rows) {
    if (!r || typeof r.booking_id !== "string" || typeof r.path !== "string" || !r.path) continue;
    // Only files under this booking's own folder: a bad row must not reach
    // another booking's media.
    if (!r.path.startsWith(`bookings/${r.booking_id}/`)) continue;
    const list = byBooking.get(r.booking_id) ?? [];
    if (!list.some((x) => x.path === r.path)) list.push(r);
    byBooking.set(r.booking_id, list);
  }
  const out: PurgeBatch[] = [];
  for (const [booking_id, list] of byBooking) {
    for (let i = 0; i < list.length; i += size) {
      const chunk = list.slice(i, i + size);
      out.push({
        booking_id,
        paths: chunk.map((c) => c.path),
        bytes: chunk.reduce((n, c) => n + (Number(c.size_bytes) || 0), 0),
      });
    }
  }
  return out;
}
