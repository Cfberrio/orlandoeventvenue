import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertCircle,
  ArrowDownUp,
  CalendarDays,
  CheckCircle2,
  Clapperboard,
  Clock,
  Loader2,
  Lock,
  MonitorPlay,
  Plus,
  Volume2,
  VolumeX,
} from "lucide-react";
import { cn, EMAIL_REGEX } from "@/lib/utils";
import MomentCard from "@/components/production/MomentCard";
import {
  formatClock,
  isValidLink,
  LIGHTING_META,
  MAX_MOMENTS,
  moveMoment,
  newMoment,
  normalizeMoments,
  PACKAGE_LABELS,
  scheduleErrorMessage,
  scheduleProblems,
  sortByTime,
  toSavePayload,
  type LightingPreset,
  type ScheduleData,
  type SchedulePayload,
} from "@/lib/productionSchedule";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

type SaveState = "idle" | "saving" | "saved" | "error";

const TOKEN_KEY = "oev_production_token";

async function callOpen(args: { token?: string; reservation?: string; email?: string }) {
  const { data, error } = await supabase.rpc(
    "production_schedule_open" as never,
    {
      p_token: args.token || null,
      p_reservation_number: args.reservation || null,
      p_email: args.email || null,
    } as never,
  );
  if (error) throw new Error(error.message);
  return data as unknown as SchedulePayload;
}

async function callSave(token: string, data: ScheduleData, submit: boolean) {
  const { data: res, error } = await supabase.rpc(
    "production_schedule_save" as never,
    { p_token: token, p_schedule: toSavePayload(data), p_submit: submit } as never,
  );
  if (error) throw new Error(error.message);
  return res as unknown as SchedulePayload;
}

function toData(p: SchedulePayload): ScheduleData {
  const s = p.schedule;
  return {
    items: normalizeMoments(s.items),
    audio_needed: typeof s.audio_needed === "boolean" ? s.audio_needed : null,
    lighting_preset: (s.lighting_preset as LightingPreset | null) ?? null,
    lighting_notes: s.lighting_notes ?? "",
    general_notes: s.general_notes ?? "",
    contact_phone: s.contact_phone ?? "",
  };
}

function formatDeadline(iso: string) {
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "long", month: "short", day: "numeric" })} at ${d.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" })}`;
}

function formatEventDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

const HelpLine = () => (
  <p className="text-center text-xs text-muted-foreground">
    Questions? Call or text{" "}
    <a href="tel:+14079745979" className="font-medium text-foreground hover:underline">
      (407) 974-5979
    </a>
  </p>
);

export default function ProductionSchedule() {
  const [params, setParams] = useSearchParams();
  const [payload, setPayload] = useState<SchedulePayload | null>(null);
  const [data, setData] = useState<ScheduleData | null>(null);
  const [opening, setOpening] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [reservation, setReservation] = useState("");
  const [email, setEmail] = useState("");

  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [showProblems, setShowProblems] = useState(false);
  const [uploadsBusy, setUploadsBusy] = useState(0);

  const dirty = useRef(false);
  const inFlight = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dataRef = useRef<ScheduleData | null>(null);
  dataRef.current = data;

  // check feature
  const check = useCheckFeature(
    data
      ? [
          { name: "moments", ok: data.items.length > 0 && data.items.length <= MAX_MOMENTS, label: "moments", message: "Please add at least one moment." },
          ...data.items.flatMap((moment) => [
            { name: `moment-${moment.id}-title`, ok: !!moment.title.trim() && moment.title.length <= 200, label: "moment description", message: "Please add a short description." },
            { name: `moment-${moment.id}-link`, ok: !moment.link || isValidLink(moment.link), label: "moment link", message: "Please enter a link that starts with http:// or https://." },
          ]),
          { name: "audio", ok: data.audio_needed !== null, label: "sound choice", message: "Please choose whether you need sound." },
          { name: "lighting", ok: data.lighting_preset !== "custom" || !!data.lighting_notes.trim(), label: "custom lighting", message: "Please describe the custom lighting you want." },
        ]
      : [
          {
            name: "lookup",
            ok: !!reservation.trim() || !!email.trim(),
            label: "reservation number or email",
            message: "Please enter your reservation number or email address.",
          },
          {
            name: "lookup-email",
            ok: !email.trim() || EMAIL_REGEX.test(email.trim()),
            label: "email",
            message: "Please enter a valid email address.",
          },
        ],
  );

  const token = payload?.token ?? null;
  const editable = !!payload?.editable;

  const loadPayload = (p: SchedulePayload) => {
    check.reset();
    setPayload(p);
    setData(toData(p));
    dirty.current = false;
    try {
      sessionStorage.setItem(TOKEN_KEY, p.token);
    } catch {
      // private mode
    }
    if (params.get("t") !== p.token) setParams({ t: p.token }, { replace: true });
  };

  // Open from the email link (?t=) or a token kept from this session.
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = sessionStorage.getItem(TOKEN_KEY);
    } catch {
      stored = null;
    }
    const t = params.get("t") || stored;
    if (!t || payload) return;
    setOpening(true);
    callOpen({ token: t })
      .then(loadPayload)
      .catch((e) => {
        try {
          sessionStorage.removeItem(TOKEN_KEY);
        } catch {
          // ignore
        }
        setLookupError(params.get("t") ? scheduleErrorMessage(e.message) : null);
      })
      .finally(() => setOpening(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (opening) return;
    if (!check.run()) return;
    setLookupError(null);
    if (!reservation.trim() && !email.trim()) {
      setLookupError("Please enter your reservation number or email address.");
      return;
    }
    setOpening(true);
    try {
      loadPayload(await callOpen({ reservation: reservation.trim(), email: email.trim() }));
    } catch (err) {
      setLookupError(scheduleErrorMessage(err instanceof Error ? err.message : ""));
    } finally {
      setOpening(false);
    }
  };

  // ---- Autosave -----------------------------------------------------------
  const flush = useCallback(async (): Promise<void> => {
    if (!token || !editable) return;
    if (inFlight.current) {
      await inFlight.current;
      if (!dirty.current) return;
    }
    const snapshot = dataRef.current;
    if (!snapshot || !dirty.current) return;
    dirty.current = false;
    setSaveState("saving");
    const run = (async (): Promise<boolean> => {
      try {
        const res = await callSave(token, snapshot, false);
        setPayload(res);
        setSaveState("saved");
        setSaveError(null);
        return true;
      } catch (err) {
        dirty.current = true;
        setSaveState("error");
        setSaveError(scheduleErrorMessage(err instanceof Error ? err.message : ""));
        if (err instanceof Error && err.message.includes("editing_closed")) {
          setPayload((p) => (p ? { ...p, editable: false } : p));
        }
        return false;
      }
    })();
    inFlight.current = run.then(() => undefined);
    const ok = await run;
    inFlight.current = null;
    // Edits made while this save was running: save them too (never after a failure).
    if (ok && dirty.current) void flush();
  }, [token, editable]);

  /** Every edit goes through here, computed from the latest data (not the render snapshot). */
  const updateWith = (fn: (prev: ScheduleData) => ScheduleData) => {
    const prev = dataRef.current;
    if (!prev) return;
    const next = fn(prev);
    if (next === prev) return;
    dataRef.current = next;
    setData(next);
    dirty.current = true;
    setJustSubmitted(false);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 1200);
  };
  const update = (next: ScheduleData) => updateWith(() => next);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current || uploadsBusy > 0) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploadsBusy]);

  const handleSubmit = async () => {
    if (submitting || uploadsBusy > 0) return;
    if (!check.run()) return;
    if (!token || !data) return;
    const problems = scheduleProblems(data);
    if (problems.length) {
      setShowProblems(true);
      document.getElementById("review")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    if (inFlight.current) await inFlight.current;
    setSubmitting(true);
    setSaveError(null);
    try {
      const snapshot = dataRef.current ?? data;
      const res = await callSave(token, snapshot, true);
      setPayload(res);
      // Edits typed while the submit was in flight stay dirty and autosave.
      if (dataRef.current === snapshot) dirty.current = false;
      setSaveState("saved");
      setJustSubmitted(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setSaveError(scheduleErrorMessage(err instanceof Error ? err.message : ""));
    } finally {
      setSubmitting(false);
    }
  };

  // ---- Lookup screen ------------------------------------------------------
  if (!payload || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md shadow-lg">
          <CardHeader className="text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
              <Clapperboard className="h-6 w-6 text-primary" />
            </div>
            <CardTitle className="text-2xl">Production Schedule</CardTitle>
            <CardDescription>
              Tell our technician what to show on the screen, what to play and when. Enter your reservation number or the
              email you booked with.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {opening && !reservation && !email ? (
              <div className="flex justify-center py-6">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : (
              <form noValidate onSubmit={handleLookup} className="space-y-4">
                <CheckField check={check} name="lookup" className="space-y-2">
                  <Label htmlFor="reservation">Reservation Number</Label>
                  <Input
                    id="reservation"
                    placeholder="OEV-XXXXXX"
                    value={reservation}
                    onChange={(e) => setReservation(e.target.value.toUpperCase())}
                    maxLength={20}
                    autoComplete="off"
                    disabled={opening}
                  />
                </CheckField>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <div className="flex-1 border-t" />
                  <span>or</span>
                  <div className="flex-1 border-t" />
                </div>
                <CheckField check={check} name="lookup-email" className="space-y-2">
                  <Label htmlFor="email">Email Address</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    disabled={opening}
                  />
                </CheckField>
                {lookupError && (
                  <Alert variant="destructive">
                    <AlertDescription>{lookupError}</AlertDescription>
                  </Alert>
                )}
                <Button type="submit" className="w-full" disabled={opening}>
                  {opening ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Looking up…
                    </>
                  ) : (
                    "Continue"
                  )}
                </Button>
              </form>
            )}
            <HelpLine />
          </CardContent>
        </Card>
      </div>
    );
  }

  // ---- Editor -------------------------------------------------------------
  const b = payload.booking;
  const status = payload.schedule.status;
  const problems = scheduleProblems(data);
  const start = formatClock(b.start_time);
  const end = formatClock(b.end_time);
  const pkgStart = formatClock(b.package_start_time);
  const pkgEnd = formatClock(b.package_end_time);
  const firstName = (b.full_name || "").trim().split(/\s+/)[0];

  const setItem = (id: string, fn: (m: ScheduleData["items"][number]) => ScheduleData["items"][number]) =>
    updateWith((prev) => {
      const idx = prev.items.findIndex((x) => x.id === id);
      // The moment was removed (e.g. while a file was uploading): drop the change.
      if (idx < 0) return prev;
      const items = prev.items.slice();
      items[idx] = fn(items[idx]);
      return { ...prev, items };
    });

  return (
    <div className="min-h-screen bg-muted/30 pb-32">
      {/* Header */}
      <div className="bg-foreground text-background">
        <div className="mx-auto max-w-3xl px-4 py-8 sm:py-10">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Orlando Event Venue</p>
          <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">Production Schedule</h1>
          <p className="mt-2 max-w-xl text-sm text-background/75">
            {firstName ? `Hi ${firstName}! ` : ""}Add each moment you want on the screen or through the speakers. We save as
            you go. Submit when you're done.
          </p>
          <div className="mt-5 flex flex-wrap gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-background/10 px-3 py-1.5">
              <CalendarDays className="h-3.5 w-3.5" /> {formatEventDate(b.event_date)}
            </span>
            {start && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-background/10 px-3 py-1.5">
                <Clock className="h-3.5 w-3.5" /> {start}
                {end ? ` – ${end}` : ""}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-full bg-background/10 px-3 py-1.5">
              <MonitorPlay className="h-3.5 w-3.5" /> {PACKAGE_LABELS[b.package || ""] || "Production"}
              {pkgStart && pkgEnd ? ` · ${pkgStart} – ${pkgEnd}` : ""}
            </span>
            {b.reservation_number && (
              <span className="inline-flex items-center rounded-full bg-background/10 px-3 py-1.5 font-mono">{b.reservation_number}</span>
            )}
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
        {/* Status banners */}
        {justSubmitted && (
          <Alert className="border-green-600/40 bg-green-50 text-green-900 dark:bg-green-950/30 dark:text-green-100">
            <CheckCircle2 className="h-4 w-4 !text-green-600" />
            <AlertDescription>
              <strong>Got it, thank you!</strong> Your schedule is with our production team. You can still make changes
              until {formatDeadline(payload.edit_deadline)}.
            </AlertDescription>
          </Alert>
        )}
        {!editable ? (
          <Alert>
            <Lock className="h-4 w-4" />
            <AlertDescription>
              Editing closed 24 hours before your event. This is what our technician has. For last-minute changes, call or
              text (407) 974-5979.
            </AlertDescription>
          </Alert>
        ) : (
          !justSubmitted && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3 text-sm">
              <span className="inline-flex items-center gap-2">
                <Clock className="h-4 w-4 text-primary" />
                You can edit until <strong>{formatDeadline(payload.edit_deadline)}</strong>
              </span>
              <span
                className={cn(
                  "rounded-full px-2.5 py-1 text-xs font-semibold",
                  status === "submitted" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800",
                )}
              >
                {status === "submitted" ? "Submitted" : "Not submitted yet"}
              </span>
            </div>
          )
        )}

        {/* Tips */}
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { t: "Horizontal 16:9", d: "1920×1080 looks best. Vertical videos will show with black bars." },
            { t: "Best formats", d: "MP4 videos, PDF or PowerPoint slides, PNG/JPG photos, MP3/WAV audio." },
            { t: "Order matters", d: "One moment per video, slideshow, song set or lighting change, in order." },
          ].map((tip) => (
            <div key={tip.t} className="rounded-2xl border bg-card p-4">
              <p className="text-sm font-semibold">{tip.t}</p>
              <p className="mt-1 text-xs text-muted-foreground">{tip.d}</p>
            </div>
          ))}
        </div>

        {/* 1. Moments */}
        <CheckField check={check} name="moments" className="space-y-3">
        <section className="space-y-3">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-primary">Step 1</p>
              <h2 className="text-xl font-bold">Your moments</h2>
            </div>
            {editable && data.items.length > 1 && (
              <Button type="button" variant="outline" size="sm" onClick={() => updateWith((prev) => ({ ...prev, items: sortByTime(prev.items) }))}>
                <ArrowDownUp className="mr-1.5 h-4 w-4" /> Sort by time
              </Button>
            )}
          </div>

          {data.items.length === 0 && (
            <div className="rounded-2xl border border-dashed bg-card px-6 py-10 text-center">
              <Clapperboard className="mx-auto h-8 w-8 text-muted-foreground" />
              <p className="mt-3 font-semibold">No moments yet</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Example: "6:15 PM, entrance video for the birthday girl" or "6:00–10:00 PM, photo slideshow on loop".
              </p>
            </div>
          )}

          {data.items.map((m, i) => (
            <MomentCard
              key={m.id}
              index={i}
              total={data.items.length}
              moment={m}
              token={payload.token}
              disabled={!editable}
              onChange={(fn) => setItem(m.id, fn)}
              onMove={(dir) => updateWith((prev) => ({ ...prev, items: moveMoment(prev.items, prev.items.findIndex((x) => x.id === m.id), dir) }))}
              onRemove={() => updateWith((prev) => ({ ...prev, items: prev.items.filter((x) => x.id !== m.id) }))}
              onUploadingChange={(busy) => setUploadsBusy((n) => Math.max(0, n + (busy ? 1 : -1)))}
              check={check}
            />
          ))}

          {editable && data.items.length < MAX_MOMENTS && (
            <Button
              type="button"
              variant="outline"
              className="h-14 w-full rounded-2xl border-2 border-dashed text-base"
              onClick={() => updateWith((prev) => ({ ...prev, items: [...prev.items, newMoment()] }))}
            >
              <Plus className="mr-2 h-5 w-5" /> Add a moment
            </Button>
          )}
        </section>
        </CheckField>

        {/* 2. Room setup */}
        <section className="space-y-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-primary">Step 2</p>
            <h2 className="text-xl font-bold">Sound & lighting</h2>
          </div>
          <div className="space-y-6 rounded-2xl border bg-card p-4 sm:p-5">
            <CheckField check={check} name="audio" className="space-y-2">
              <Label>Do you need sound through the venue speakers?</Label>
              <p className="text-xs text-muted-foreground">Choose Yes if any video has sound or you want music played.</p>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { v: true, label: "Yes", Icon: Volume2 },
                  { v: false, label: "No", Icon: VolumeX },
                ].map(({ v, label, Icon }) => (
                  <button
                    key={label}
                    type="button"
                    disabled={!editable}
                    aria-pressed={data.audio_needed === v}
                    onClick={() => update({ ...data, audio_needed: v })}
                    className={cn(
                      "flex items-center justify-center gap-2 rounded-xl border px-3 py-3 text-sm font-medium transition-colors",
                      data.audio_needed === v ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted",
                      !editable && "cursor-not-allowed opacity-70",
                    )}
                  >
                    <Icon className="h-4 w-4" /> {label}
                  </button>
                ))}
              </div>
            </CheckField>

            <CheckField check={check} name="lighting" className="space-y-2">
              <Label>Room lighting during your event</Label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(Object.keys(LIGHTING_META) as LightingPreset[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    disabled={!editable}
                    aria-pressed={data.lighting_preset === k}
                    onClick={() => update({ ...data, lighting_preset: k })}
                    className={cn(
                      "rounded-xl border px-3 py-2.5 text-left transition-colors",
                      data.lighting_preset === k ? "border-primary bg-primary/10" : "hover:bg-muted",
                      !editable && "cursor-not-allowed opacity-70",
                    )}
                  >
                    <span className={cn("block text-sm font-semibold", data.lighting_preset === k && "text-primary")}>{LIGHTING_META[k].label}</span>
                    <span className="block text-xs text-muted-foreground">{LIGHTING_META[k].hint}</span>
                  </button>
                ))}
              </div>
              <Textarea
                data-check-focus=""
                value={data.lighting_notes}
                onChange={(e) => update({ ...data, lighting_notes: e.target.value })}
                placeholder="Colors, accent lights, spotlight on the stage… (optional unless you chose Custom)"
                rows={2}
                maxLength={4000}
                disabled={!editable}
              />
            </CheckField>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="phone">Day-of contact phone (optional)</Label>
                <Input
                  id="phone"
                  type="tel"
                  value={data.contact_phone}
                  onChange={(e) => update({ ...data, contact_phone: e.target.value })}
                  placeholder="Who should the technician call?"
                  maxLength={40}
                  disabled={!editable}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="general">Anything else we should know? (optional)</Label>
              <Textarea
                id="general"
                value={data.general_notes}
                onChange={(e) => update({ ...data, general_notes: e.target.value })}
                placeholder="Microphones, a run-through before guests arrive, who gives the cues…"
                rows={3}
                maxLength={4000}
                disabled={!editable}
              />
            </div>
          </div>
        </section>

        {/* 3. Review */}
        {editable && (
          <section id="review" className="space-y-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-primary">Step 3</p>
              <h2 className="text-xl font-bold">Review & submit</h2>
            </div>
            <div className="space-y-3 rounded-2xl border bg-card p-4 sm:p-5">
              {showProblems && problems.length > 0 ? (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>
                    <p className="font-semibold">A few things to fix first:</p>
                    <ul className="mt-1 list-disc pl-5">
                      {problems.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {data.items.length} moment{data.items.length === 1 ? "" : "s"} ·{" "}
                  {data.audio_needed === null ? "sound not chosen" : data.audio_needed ? "sound on" : "no sound"} ·{" "}
                  {data.lighting_preset ? `${LIGHTING_META[data.lighting_preset].label.toLowerCase()} lighting` : "lighting not chosen"}
                </p>
              )}
              {saveError && (
                <Alert variant="destructive">
                  <AlertDescription>{saveError}</AlertDescription>
                </Alert>
              )}
              <CheckSummary check={check} />
              <Button type="button" size="lg" className="w-full" onClick={handleSubmit} disabled={submitting || uploadsBusy > 0}>
                {submitting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Submitting…
                  </>
                ) : uploadsBusy > 0 ? (
                  "Waiting for uploads…"
                ) : status === "submitted" ? (
                  "Submit changes"
                ) : (
                  "Submit my schedule"
                )}
              </Button>
            </div>
          </section>
        )}

        <HelpLine />
      </div>

      {/* Save indicator */}
      {editable && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 backdrop-blur">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              {uploadsBusy > 0 ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading… keep this page open
                </>
              ) : saveState === "saving" ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving…
                </>
              ) : saveState === "error" ? (
                <span className="text-destructive">
                  Not saved.{" "}
                  <button type="button" className="font-semibold underline" onClick={() => { setSaveState("idle"); void flush(); }}>
                    Try again
                  </button>
                </span>
              ) : saveState === "saved" ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-green-600" /> All changes saved
                </>
              ) : (
                "Changes save automatically"
              )}
            </span>
            <Button type="button" size="sm" onClick={handleSubmit} disabled={submitting || uploadsBusy > 0}>
              {status === "submitted" ? "Submit changes" : "Submit"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
