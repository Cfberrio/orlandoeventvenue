// Date math and grouping for the week / month calendar on the OEV Lessee
// Dashboard (ClickUp 1dfqjx71hkt). Days are plain YYYY-MM-DD strings; the
// server (public._lease_calendar) already speaks Orlando time.
import type { Lang } from "@/lib/leaseRequest";
import type { CalendarEntry } from "@/lib/lesseePortal";

export type CalendarView = "week" | "month";

const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(day: string, n: number): string {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
}

/** Same day n months away, kept inside shorter months (Jan 31 + 1 = Feb 28). */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return ymd(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))));
}

export const weekStart = (day: string) => addDays(day, -utc(day).getUTCDay());

/** Days on screen: Sunday to Saturday, whole weeks in the month view. */
export function visibleRange(view: CalendarView, anchor: string): { from: string; to: string } {
  if (view === "week") {
    const from = weekStart(anchor);
    return { from, to: addDays(from, 6) };
  }
  const first = `${anchor.slice(0, 7)}-01`;
  const last = addDays(addMonths(first, 1), -1);
  return { from: weekStart(first), to: addDays(weekStart(last), 6) };
}

export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export const moveAnchor = (view: CalendarView, anchor: string, step: 1 | -1) =>
  view === "week" ? addDays(anchor, 7 * step) : addMonths(`${anchor.slice(0, 7)}-01`, step);

/** Entries of each day; a day off of several days shows on every one of them. */
export function entriesByDay(entries: CalendarEntry[], from: string, to: string): Record<string, CalendarEntry[]> {
  const out: Record<string, CalendarEntry[]> = {};
  for (const e of entries) {
    const first = e.date < from ? from : e.date;
    const last = e.end_date > to ? to : e.end_date;
    for (let d = first; d <= last; d = addDays(d, 1)) (out[d] ??= []).push(e);
  }
  for (const list of Object.values(out)) {
    list.sort((a, b) => (a.all_day ? "" : a.start ?? "").localeCompare(b.all_day ? "" : b.start ?? ""));
  }
  return out;
}

const locale = (lang: Lang) => (lang === "es" ? "es-US" : "en-US");
const fmt = (day: string, lang: Lang, o: Intl.DateTimeFormatOptions) =>
  utc(day).toLocaleDateString(locale(lang), { ...o, timeZone: "UTC" });

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function rangeTitle(view: CalendarView, anchor: string, lang: Lang): string {
  if (view === "month") return capital(fmt(anchor, lang, { month: "long", year: "numeric" }));
  const { from, to } = visibleRange("week", anchor);
  return `${fmt(from, lang, { month: "short", day: "numeric" })} – ${fmt(to, lang, { month: "short", day: "numeric", year: "numeric" })}`;
}

export const weekdayShort = (day: string, lang: Lang) => capital(fmt(day, lang, { weekday: "short" }).replace(".", ""));
export const dayTitle = (day: string, lang: Lang) => capital(fmt(day, lang, { weekday: "long", month: "long", day: "numeric" }));
