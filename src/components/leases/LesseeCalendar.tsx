import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { STATUS_TEXT, T, timeLabel, type Lang } from "@/lib/leaseRequest";
import { L, portalCall, type CalendarEntry, type CalendarResponse, type PortalResponse } from "@/lib/lesseePortal";
import {
  dayTitle,
  daysBetween,
  entriesByDay,
  moveAnchor,
  rangeTitle,
  visibleRange,
  weekdayShort,
  type CalendarView,
} from "@/lib/lesseeCalendar";

// Week / month calendar of the OEV Lessee Dashboard (ClickUp 1dfqjx71hkt).
// The lessee sees their own hours, days off and events, with requests that
// wait for approval marked; anyone else's time only says "Not available".

const NAME: Record<CalendarEntry["type"], Record<Lang, string>> = {
  regular: L.regular,
  closed: L.dayOff,
  change: L.changedHours,
  extra: L.extraHours,
  social: L.event,
  busy: L.notAvailable,
};

const TONE: Record<CalendarEntry["type"], string> = {
  regular: "border-primary/30 bg-primary/10 text-foreground",
  change: "border-primary/30 bg-primary/10 text-foreground",
  extra: "border-primary/30 bg-primary/10 text-foreground",
  social: "border-primary bg-primary text-primary-foreground",
  closed: "border-border bg-background text-foreground",
  busy: "border-transparent bg-muted/40 text-muted-foreground",
};

const isPending = (e: CalendarEntry) => e.status === "pending";
const tone = (e: CalendarEntry) =>
  isPending(e) ? "border-dashed border-foreground/60 bg-background text-foreground" : TONE[e.type];

function hours(e: CalendarEntry, lang: Lang, compact = false): string {
  if (e.all_day || !e.start || !e.end) return L.allDay[lang];
  // "5 PM – 11:59 PM" fits a day column on one line.
  const t = (v: string) => (compact ? timeLabel(v, lang).replace(":00", "") : timeLabel(v, lang));
  return `${t(e.start)} – ${t(e.end)}${e.ends_next_day ? ` ${L.nextDay[lang]}` : ""}`;
}

function EntryBox({ e, lang, compact = false }: { e: CalendarEntry; lang: Lang; compact?: boolean }) {
  return (
    <span className={cn("block rounded border px-2 py-1 leading-snug", compact ? "px-1.5 text-xs" : "text-sm", tone(e))}>
      <span className="block break-words font-medium">
        {NAME[e.type][lang]}
        {e.label ? `: ${e.label}` : ""}
      </span>
      <span className="block">{hours(e, lang, compact)}</span>
      {isPending(e) && <span className="block font-medium">{STATUS_TEXT.pending[lang]}</span>}
    </span>
  );
}

export default function LesseeCalendar({
  lang,
  session,
  today,
  version,
  onSignedOut,
}: {
  lang: Lang;
  session: string;
  today: string;
  /** Changes when a request is sent, changed or withdrawn. */
  version: unknown;
  onSignedOut: () => void;
}) {
  const [view, setView] = useState<CalendarView>("month");
  const [anchor, setAnchor] = useState(today);
  const [selected, setSelected] = useState(today);
  const [entries, setEntries] = useState<CalendarEntry[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);

  const { from, to } = useMemo(() => visibleRange(view, anchor), [view, anchor]);

  useEffect(() => {
    let stale = false;
    setStatus("loading");
    void portalCall<CalendarResponse>({ action: "calendar", session, from, to }).then((r) => {
      if (stale) return;
      if ((r as PortalResponse).state === "signed_out") return onSignedOut();
      if (!r.ok) {
        setEntries([]);
        return setStatus("failed");
      }
      setEntries((r as CalendarResponse).entries);
      setStatus("ready");
    });
    return () => {
      stale = true;
    };
  }, [session, from, to, version, attempt, onSignedOut]);

  const days = useMemo(() => daysBetween(from, to), [from, to]);
  const byDay = useMemo(() => entriesByDay(entries, from, to), [entries, from, to]);
  const month = anchor.slice(0, 7);
  const has = (test: (e: CalendarEntry) => boolean) => entries.some(test);

  // The day listed under the month on a phone: always one that is on screen.
  const pick = (next: string, nextView: CalendarView = view) => {
    setAnchor(next);
    const r = visibleRange(nextView, next);
    const inMonth = nextView === "week" ? today >= r.from && today <= r.to : today.slice(0, 7) === next.slice(0, 7);
    setSelected(inMonth ? today : next);
  };

  const list = (day: string) => {
    const items = byDay[day] ?? [];
    return items.length ? (
      items.map((e, i) => <EntryBox key={`${e.type}-${e.request_id ?? e.start}-${i}`} e={e} lang={lang} />)
    ) : (
      <p className="text-sm text-muted-foreground">{L.nothingThatDay[lang]}</p>
    );
  };

  return (
    <Card className="p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{L.calendar[lang]}</h2>
        <div className="inline-flex rounded-md border p-0.5 text-sm" role="group" aria-label={L.calendarView[lang]}>
          {(["week", "month"] as CalendarView[]).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => {
                setView(v);
                // Week opens on the day in hand; month on that day's month.
                setAnchor(selected);
              }}
              className={cn("rounded px-3 py-1.5", view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground")}
            >
              {v === "week" ? L.week[lang] : L.month[lang]}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{L.calendarHelp[lang]}</p>

      <div className="my-4 flex items-center justify-between gap-2">
        <p className="font-medium" aria-live="polite">
          {rangeTitle(view, anchor, lang)}
          {status === "loading" && <Loader2 className="ml-2 inline h-4 w-4 animate-spin text-muted-foreground" aria-label={T.loading[lang]} />}
        </p>
        <div className="flex shrink-0 gap-1">
          <Button variant="outline" size="icon" aria-label={L.back[lang]} onClick={() => pick(moveAnchor(view, anchor, -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" onClick={() => pick(today)}>{L.today[lang]}</Button>
          <Button variant="outline" size="icon" aria-label={L.forward[lang]} onClick={() => pick(moveAnchor(view, anchor, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {status === "failed" ? (
        <div className="space-y-3 rounded-md border p-4 text-sm">
          <p>{L.calendarFailed[lang]}</p>
          <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>{L.tryAgain[lang]}</Button>
        </div>
      ) : view === "week" ? (
        <div className={cn("divide-y rounded-md border md:grid md:grid-cols-7 md:divide-x md:divide-y-0", status === "loading" && "opacity-60")}>
          {days.map((d) => (
            <div key={d} className="space-y-1.5 p-2.5 md:min-h-40 md:p-1.5">
              <p className={cn("text-sm font-medium", d === today && "text-primary underline underline-offset-4")}>
                <span className="md:hidden">{dayTitle(d, lang)}</span>
                <span className="hidden md:inline">{weekdayShort(d, lang)} {Number(d.slice(8))}</span>
                {d === today && <span className="sr-only"> ({L.today[lang]})</span>}
              </p>
              <div className="space-y-1.5 md:hidden">{list(d)}</div>
              <div className="hidden space-y-1 md:block">
                {(byDay[d] ?? []).map((e, i) => <EntryBox key={i} e={e} lang={lang} compact />)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className={cn(status === "loading" && "opacity-60")}>
          <div className="grid grid-cols-7 text-center text-xs text-muted-foreground" aria-hidden>
            {days.slice(0, 7).map((d) => <div key={d} className="pb-1">{weekdayShort(d, lang)}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-px overflow-hidden rounded-md border bg-border">
            {days.map((d) => {
              const items = byDay[d] ?? [];
              const label = `${dayTitle(d, lang)}: ${items.length ? items.map((e) => `${NAME[e.type][lang]}${isPending(e) ? ` (${STATUS_TEXT.pending[lang]})` : ""}`).join(", ") : L.nothingThatDay[lang]}`;
              return (
                <button
                  key={d}
                  type="button"
                  aria-label={label}
                  aria-pressed={d === selected}
                  onClick={() => setSelected(d)}
                  className={cn(
                    "flex min-h-14 flex-col items-stretch gap-1 bg-background p-1 text-left align-top focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary md:min-h-28",
                    d.slice(0, 7) !== month && "[&>*]:opacity-45",
                    d === selected && "ring-2 ring-inset ring-primary md:ring-0",
                  )}
                >
                  <span className={cn("self-center text-sm md:self-start", d === today && "rounded bg-foreground px-1.5 text-background")}>
                    {Number(d.slice(8))}
                  </span>
                  <span className="flex flex-col gap-0.5 md:hidden" aria-hidden>
                    {items.slice(0, 4).map((e, i) => <span key={i} className={cn("block h-1.5 rounded-sm border", tone(e), e.type === "busy" && "bg-muted-foreground/40")} />)}
                  </span>
                  <span className="hidden space-y-1 md:block">
                    {items.map((e, i) => <EntryBox key={i} e={e} lang={lang} compact />)}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-4 space-y-2 md:hidden" aria-live="polite">
            <p className="text-sm font-medium">{dayTitle(selected, lang)}</p>
            {list(selected)}
          </div>
        </div>
      )}

      {status === "ready" && view === "month" && (
        <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground md:hidden">
          {[
            { on: has((e) => !isPending(e) && ["regular", "change", "extra"].includes(e.type)), cls: TONE.regular, text: L.keyHours[lang] },
            { on: has((e) => !isPending(e) && e.type === "social"), cls: TONE.social, text: L.event[lang] },
            { on: has((e) => !isPending(e) && e.type === "closed"), cls: TONE.closed, text: L.dayOff[lang] },
            { on: has(isPending), cls: "border-dashed border-foreground/60", text: STATUS_TEXT.pending[lang] },
            { on: has((e) => e.type === "busy"), cls: "border-transparent bg-muted-foreground/40", text: L.notAvailable[lang] },
          ].filter((k) => k.on).map((k) => (
            <li key={k.text} className="flex items-center gap-1.5">
              <span className={cn("h-2.5 w-4 rounded-sm border", k.cls)} aria-hidden /> {k.text}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
