// Editable wording of the lessee request page (/requests/<token>) and the
// Lessee Dashboard. OEV edits it on Admin -> Leases -> "Lessee page text"; each
// saved text is a row in public.lease_request_copy (key + language). A key with
// no row shows the default written in src/lib/leaseRequest.ts.
//
// The pages read T and KIND_TEXT straight from leaseRequest.ts, so the saved
// texts are written into those objects (applyLeaseCopy) and useLeaseCopy
// re-renders the page once they are in. The defaults are copied first, so
// removing a saved text brings the default back.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { KIND_TEXT, T, type Lang, type RequestKind } from "@/lib/leaseRequest";

export interface CopyRow {
  key: string;
  lang: Lang;
  value: string;
}

export interface CopyField {
  key: string;
  label: string;
  group: string;
  /** One sentence per line on the page (a bulleted list). */
  list?: boolean;
  long?: boolean;
  hint?: string;
}

type TextKey = keyof typeof T;

const KINDS: RequestKind[] = ["closed", "change", "extra", "social"];
const KIND_NAME: Record<RequestKind, string> = {
  closed: "Closed / day off",
  change: "Different hours",
  extra: "Extra hours",
  social: "Social",
};

/** What OEV can edit, in page order, with a plain-English label. */
export const COPY_FIELDS: CopyField[] = [
  { key: "T.title", label: "Page title", group: "Top of the page" },
  { key: "T.subtitle", label: "Line under the title", group: "Top of the page" },
  { key: "T.who", label: "Step 1 heading", group: "Steps" },
  { key: "T.what", label: "Step 2 heading", group: "Steps" },
  { key: "T.details", label: "Step 3 heading", group: "Steps" },
  ...KINDS.flatMap((k) => [
    { key: `kind.${k}.title`, label: `${KIND_NAME[k]}: name`, group: "Request types" },
    { key: `kind.${k}.help`, label: `${KIND_NAME[k]}: explanation`, group: "Request types", long: true },
  ]),
  {
    key: "T.noticeHours",
    label: "Notice rule for hours requests",
    group: "Rules shown to the lessee",
    long: true,
    hint: "Text only. The 30-day short-notice flag itself does not change.",
  },
  { key: "T.onlyRequest", label: "\"A request is only a request\"", group: "Rules shown to the lessee", long: true },
  {
    key: "T.socialRules",
    label: "Social rules (one per line)",
    group: "Rules shown to the lessee",
    list: true,
    hint: "Text only. The calendar still enforces Sunday 7 PM, third Thursday 7–9 PM and the 11:59 PM end. Ask Cristian to change a rule itself.",
  },
  { key: "T.date", label: "Date", group: "Form labels" },
  { key: "T.firstDay", label: "First day", group: "Form labels" },
  { key: "T.lastDay", label: "Last day", group: "Form labels" },
  { key: "T.start", label: "Start", group: "Form labels" },
  { key: "T.end", label: "End", group: "Form labels" },
  { key: "T.startSocial", label: "Start (social)", group: "Form labels" },
  { key: "T.endSocial", label: "End (social)", group: "Form labels" },
  { key: "T.pastMidnight", label: "Ends after midnight", group: "Form labels" },
  { key: "T.eventName", label: "Event name", group: "Form labels" },
  { key: "T.guests", label: "Expected guests", group: "Form labels" },
  { key: "T.yourName", label: "Your name", group: "Form labels" },
  { key: "T.phone", label: "Phone", group: "Form labels" },
  { key: "T.notes", label: "Notes", group: "Form labels" },
  { key: "T.notesHoursPh", label: "Notes example (hours)", group: "Form labels", long: true },
  { key: "T.notesSocialPh", label: "Notes example (social)", group: "Form labels", long: true },
  { key: "T.send", label: "Send button", group: "Buttons and answers" },
  { key: "T.checking", label: "While checking the calendar", group: "Buttons and answers" },
  { key: "T.open", label: "When the time works", group: "Buttons and answers" },
  { key: "T.regularThen", label: "Their regular hours (heading)", group: "Buttons and answers" },
  { key: "T.noRegularThen", label: "No regular hours that day", group: "Buttons and answers" },
  {
    key: "T.shortNotice",
    label: "Short-notice warning",
    group: "Buttons and answers",
    long: true,
    hint: "Keep {n}: it becomes the number of days.",
  },
  { key: "T.sentTitle", label: "After sending: title", group: "Buttons and answers" },
  { key: "T.sentBody", label: "After sending: text", group: "Buttons and answers", long: true },
  { key: "T.another", label: "Send another request", group: "Buttons and answers" },
  { key: "T.upcoming", label: "Their upcoming requests (heading)", group: "Buttons and answers" },
  { key: "T.inactiveTitle", label: "Link not active: title", group: "Errors" },
  { key: "T.inactiveBody", label: "Link not active: text", group: "Errors", long: true },
  { key: "T.busy", label: "Too many requests", group: "Errors", long: true },
  { key: "T.failed", label: "Something went wrong", group: "Errors", long: true },
  { key: "T.checkFailed", label: "Could not check", group: "Errors" },
];

const FIELD_KEYS = new Set(COPY_FIELDS.map((f) => f.key));

// Defaults, copied once before anything is overwritten.
const DEFAULT_T = JSON.parse(JSON.stringify(T)) as typeof T;
const DEFAULT_KIND = JSON.parse(JSON.stringify(KIND_TEXT)) as typeof KIND_TEXT;

/** The text in the code for one key, as the editor shows it (lists one per line). */
export function defaultCopy(key: string, lang: Lang): string {
  if (key.startsWith("T.")) {
    const v = (DEFAULT_T[key.slice(2) as TextKey] as Record<Lang, string | string[]>)[lang];
    return Array.isArray(v) ? v.join("\n") : v;
  }
  const [, kind, part] = key.split(".") as [string, RequestKind, "title" | "help"];
  return DEFAULT_KIND[kind][lang][part];
}

function setCopy(key: string, lang: Lang, value: string) {
  if (key.startsWith("T.")) {
    const entry = T[key.slice(2) as TextKey] as Record<Lang, string | string[]>;
    entry[lang] = Array.isArray(entry[lang])
      ? value.split("\n").map((l) => l.trim()).filter(Boolean)
      : value;
    return;
  }
  const [, kind, part] = key.split(".") as [string, RequestKind, "title" | "help"];
  KIND_TEXT[kind][lang][part] = value;
}

/** Puts the defaults back, then the saved texts on top. Unknown keys are ignored. */
export function applyLeaseCopy(rows: CopyRow[]): void {
  for (const f of COPY_FIELDS) {
    for (const lang of ["en", "es"] as Lang[]) setCopy(f.key, lang, defaultCopy(f.key, lang));
  }
  for (const r of rows) {
    if (!FIELD_KEYS.has(r.key) || (r.lang !== "en" && r.lang !== "es") || !r.value?.trim()) continue;
    setCopy(r.key, r.lang, r.value);
  }
}

export const LEASE_COPY_QUERY_KEY = ["lease-request-copy"];

export async function fetchLeaseCopy(): Promise<CopyRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).from("lease_request_copy").select("key, lang, value");
  if (error) throw error;
  return (data ?? []) as CopyRow[];
}

/**
 * Loads OEV's saved texts into the page. Returns true once they are applied
 * (or failed to load: the page then keeps the defaults rather than waiting).
 */
export function useLeaseCopy(): boolean {
  const { data, isError } = useQuery({
    queryKey: LEASE_COPY_QUERY_KEY,
    queryFn: fetchLeaseCopy,
    staleTime: 5 * 60_000,
    retry: 1,
  });
  const [applied, setApplied] = useState(0);
  useEffect(() => {
    if (!data) return;
    applyLeaseCopy(data);
    setApplied((n) => n + 1);
  }, [data]);
  return applied > 0 || isError;
}
