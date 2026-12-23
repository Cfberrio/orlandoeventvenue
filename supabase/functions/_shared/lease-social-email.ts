// Decision emails for lease event requests ("social" in code) (ClickUp 1dfqjx70rt4, Luis
// 2026-12-17): the tenant hears back the way an external booking does, in the
// same branded layout as E01. Pure: no Deno or network imports.
import {
  displayTitle,
  emailShell,
  escapeHtml,
  gap,
  heroModule,
  para,
  referenceModule,
  signature,
  textModule,
} from "./email-layout.ts";
import { formatTime12 } from "./lease-social.ts";

export type SocialDecision = "approved" | "declined" | "cancelled";

export interface SocialDecisionRow {
  event_date: string; // YYYY-MM-DD
  start_time: string; // HH:MM or HH:MM:SS
  end_time: string;
  ends_next_day: boolean;
  event_name: string;
  expected_guests: number | null;
  decision_note: string | null;
}

export interface SocialDecisionEmail {
  subject: string;
  text: string;
  html: string;
}

function longDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

export function socialWhen(r: SocialDecisionRow): string {
  const end = formatTime12(r.end_time.slice(0, 5)) + (r.ends_next_day ? " (next day)" : "");
  return `${longDate(r.event_date)}, ${formatTime12(r.start_time.slice(0, 5))} to ${end}`;
}

/** "Delia", "Delia and Raúl", "Delia, Raúl and Ana" from full names. */
export function greetingNames(names: string[]): string {
  const first = [...new Set(names.map((n) => n.trim().split(/\s+/)[0]).filter(Boolean))];
  if (first.length === 0) return "there";
  if (first.length === 1) return first[0];
  return `${first.slice(0, -1).join(", ")} and ${first[first.length - 1]}`;
}

const COPY: Record<SocialDecision, { title: string; preview: string; lines: string[] }> = {
  approved: {
    title: "Your Event Is Confirmed",
    preview: "It's on the venue calendar.",
    lines: [
      "Your event is approved and on the venue calendar. Those hours are yours.",
      "Same entry as always: the lockbox and the magnetic key.",
      "If there is a charge, the invoice comes in a separate email.",
    ],
  },
  declined: {
    title: "We Can't Host This Event",
    preview: "Please pick another date.",
    lines: [
      "We can't approve this event request, so nothing was added to the calendar.",
      "Please send a new request with another date or time on the OEV Lessee Dashboard or your request link.",
    ],
  },
  cancelled: {
    title: "Your Event Was Cancelled",
    preview: "It's off the venue calendar.",
    lines: [
      "This event was cancelled and is no longer on the venue calendar.",
      "If you still want a date, send a new request on the OEV Lessee Dashboard or your request link.",
    ],
  },
};

export function buildSocialDecisionEmail(
  decision: SocialDecision,
  row: SocialDecisionRow,
  recipientNames: string[],
): SocialDecisionEmail {
  const copy = COPY[decision];
  const hi = escapeHtml(greetingNames(recipientNames));
  const when = socialWhen(row);
  const note = row.decision_note?.trim() || null;

  const body =
    heroModule({ display: displayTitle(copy.title, { size: 34 }) }) +
    gap() +
    textModule(
      `<p style="margin:0;font-size:16px;font-family:Arial,Helvetica,sans-serif;">Hi <strong>${hi}</strong>,</p>` +
        copy.lines.map((l) => para(escapeHtml(l))).join("") +
        (note ? para(`Note from Luis: ${escapeHtml(note)}`) : "") +
        para("Questions? Reply here or write in the group.") +
        signature(),
    ) +
    gap() +
    referenceModule([
      ["Event", escapeHtml(row.event_name)],
      ["When", escapeHtml(when)],
      ["Guests", row.expected_guests ? String(row.expected_guests) : "Not given"],
      ["Status", decision === "approved" ? "Confirmed" : decision === "declined" ? "Not approved" : "Cancelled"],
    ]);

  const subject = `${copy.title}: ${row.event_name}, ${longDate(row.event_date)}`;
  const text = [
    `Hi ${greetingNames(recipientNames)},`,
    ...copy.lines,
    ...(note ? [`Note from Luis: ${note}`] : []),
    `${row.event_name}: ${when}.`,
    "Questions? Reply here or write in the group.",
  ].join("\n\n");

  return { subject, text, html: emailShell({ title: copy.title, preview: copy.preview, body }) };
}
