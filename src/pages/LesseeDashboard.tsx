import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { AlertTriangle, CalendarCheck, Loader2, LogOut, Mail, XCircle } from "lucide-react";
import oevLogoIcon from "@/assets/oev-icon.svg";
import { EMAIL_REGEX } from "@/lib/utils";
import {
  KIND_TEXT,
  LANG_LABEL,
  STATUS_TEXT,
  T,
  TIME_OPTIONS,
  endTimeOptions,
  dayLabel,
  initialLang,
  reasonText,
  requestWhen,
  spanLabel,
  timeLabel,
  type HoursSpan,
  type Lang,
  type ReasonCode,
  type RequestKind,
} from "@/lib/leaseRequest";
import { useLeaseCopy } from "@/lib/leaseRequestCopy";
import {
  L,
  LESSEE_CODE_LENGTH,
  clearSession,
  fill,
  portalCall,
  portalReasonText,
  readSession,
  requestActions,
  saveSession,
  savePreview,
  type CalendarEntry,
  type Dashboard,
  type PortalRequest,
  type PortalResponse,
} from "@/lib/lesseePortal";

// OEV Lessee Dashboard: orlandoeventvenue.org/lessee (ClickUp 1dfqjx71c82).
// D&R, FCG and Global Ministries sign in with a code sent to the email on
// their lease contact, see their own schedule and requests, and send, change
// or withdraw requests. Nothing here changes a calendar: Orlando Event Venue
// approves every request on the Leases page.

const setLangStored = (l: Lang) => {
  try {
    localStorage.setItem("oev-lease-request-lang", l);
  } catch {
    // private mode
  }
};

function LangToggle({ lang, onChange, dark = false }: { lang: Lang; onChange: (l: Lang) => void; dark?: boolean }) {
  return (
    <div
      className={`inline-flex rounded-md border p-0.5 text-sm ${dark ? "border-white/40" : ""}`}
      role="group"
      aria-label="Language / Idioma"
    >
      {(["en", "es"] as Lang[]).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => onChange(l)}
          aria-pressed={lang === l}
          className={`px-2 sm:px-3 py-1 rounded ${
            lang === l
              ? dark ? "bg-white text-primary" : "bg-primary text-primary-foreground"
              : dark ? "text-primary-foreground/90" : "text-muted-foreground"
          }`}
        >
          {dark ? (
            <>
              <span className="sm:hidden">{l.toUpperCase()}</span>
              <span className="hidden sm:inline">{LANG_LABEL[l]}</span>
            </>
          ) : (
            LANG_LABEL[l]
          )}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ login
function LoginCard({ lang, setLang, onSignedIn }: { lang: Lang; setLang: (l: Lang) => void; onSignedIn: () => void }) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const sendCode = async () => {
    const e = email.trim().toLowerCase();
    if (!EMAIL_REGEX.test(e)) {
      setError(L.badEmail[lang]);
      return;
    }
    setBusy(true);
    setError(null);
    const r = await portalCall({ action: "send_code", email: e });
    setBusy(false);
    if (r.ok) {
      setEmail(e);
      setCode("");
      setStep("code");
      setResendIn(30);
    } else {
      setError(r.state === "busy" ? T.busy[lang] : T.failed[lang]);
    }
  };

  const verify = async (value: string) => {
    if (value.length !== LESSEE_CODE_LENGTH || busy) return;
    setBusy(true);
    setError(null);
    const r = await portalCall({ action: "verify_code", email, code: value });
    setBusy(false);
    if (r.ok && r.session) {
      saveSession(r.session);
      onSignedIn();
      return;
    }
    setCode("");
    setError(r.state === "busy" ? T.busy[lang] : r.state === "wrong_code" || r.state === "bad_request" ? L.wrongCode[lang] : T.failed[lang]);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary via-primary to-primary/70 p-4">
      <Card className="w-full max-w-md p-6 space-y-5">
        <div className="flex justify-end">
          <LangToggle lang={lang} onChange={setLang} />
        </div>
        <div className="text-center space-y-2">
          <img src={oevLogoIcon} alt="Orlando Event Venue" className="h-20 w-auto mx-auto" />
          <h1 className="text-2xl font-semibold">{L.title[lang]}</h1>
          <p className="text-sm text-muted-foreground">
            {step === "email" ? L.loginLead[lang] : fill(L.codeLead[lang], { email })}
          </p>
        </div>

        {step === "email" ? (
          <form
            noValidate
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void sendCode();
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="lessee-email">{L.email[lang]}</Label>
              <Input
                id="lessee-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={busy}
                autoFocus
              />
            </div>
            {error && <p className="text-sm text-red-700">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {L.sendCode[lang]}
            </Button>
            <p className="text-xs text-center text-muted-foreground">{L.noAccess[lang]}</p>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
              <Mail className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{L.code[lang]}</span>
            </div>
            <div className="flex justify-center">
              <InputOTP
                maxLength={LESSEE_CODE_LENGTH}
                value={code}
                onChange={(v) => setCode(v.replace(/\D/g, ""))}
                onComplete={verify}
                disabled={busy}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
              >
                <InputOTPGroup>
                  {Array.from({ length: LESSEE_CODE_LENGTH }, (_, i) => (
                    <InputOTPSlot key={i} index={i} className="h-12 w-11 text-lg" />
                  ))}
                </InputOTPGroup>
              </InputOTP>
            </div>
            {error && <p className="text-sm text-red-700 text-center">{error}</p>}
            <Button type="button" className="w-full" disabled={busy || code.length !== LESSEE_CODE_LENGTH} onClick={() => void verify(code)}>
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {L.signIn[lang]}
            </Button>
            <div className="flex items-center justify-between text-sm">
              <button
                type="button"
                className="text-muted-foreground hover:underline disabled:opacity-50"
                disabled={busy}
                onClick={() => {
                  setStep("email");
                  setCode("");
                  setError(null);
                }}
              >
                {L.otherEmail[lang]}
              </button>
              <button
                type="button"
                className="text-primary hover:underline disabled:opacity-50"
                disabled={busy || resendIn > 0}
                onClick={() => void sendCode()}
              >
                {resendIn > 0 ? fill(L.resendIn[lang], { n: resendIn }) : L.resend[lang]}
              </button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------- request form
const EMPTY_FORM = {
  date: "",
  end_date: "",
  start: "17:00",
  end: "21:00",
  event_name: "",
  guests: "",
  contact_name: "",
  contact_phone: "",
  notes: "",
};

type CheckState =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "ok"; shortNotice: boolean; regular: HoursSpan[] }
  | { state: "no"; reason?: ReasonCode };

function RequestForm({
  lang,
  session,
  dash,
  editing,
  onDone,
  onCancelEdit,
  onSignedOut,
}: {
  lang: Lang;
  session: string;
  dash: Dashboard;
  editing: PortalRequest | null;
  onDone: () => void;
  onCancelEdit: () => void;
  onSignedOut: () => void;
}) {
  const defaults = useCallback(
    () => ({ ...EMPTY_FORM, contact_name: dash.contact?.name ?? "", contact_phone: dash.contact?.phone ?? "" }),
    [dash.contact],
  );
  const [kind, setKind] = useState<RequestKind | "">("");
  const [form, setForm] = useState(defaults);
  const [check, setCheck] = useState<CheckState>({ state: "idle" });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const topRef = useRef<HTMLDivElement>(null);

  // Load the request being changed into the form; clear it when the change is dropped.
  const wasEditing = useRef(false);
  useEffect(() => {
    if (!editing) {
      if (wasEditing.current) {
        wasEditing.current = false;
        setKind("");
        setForm(defaults());
        setError(null);
      }
      return;
    }
    wasEditing.current = true;
    setSent(false);
    setError(null);
    setKind(editing.kind);
    setForm({
      date: editing.date,
      end_date: editing.kind === "closed" && editing.end_date !== editing.date ? editing.end_date : "",
      start: editing.start ?? "17:00",
      end: editing.end ?? "21:00",
      event_name: editing.event_name ?? "",
      guests: editing.guests ? String(editing.guests) : "",
      contact_name: editing.contact_name || dash.contact?.name || "",
      contact_phone: editing.contact_phone ?? dash.contact?.phone ?? "",
      notes: editing.notes ?? "",
    });
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [editing, dash.contact, defaults]);

  const kinds: RequestKind[] = dash.tenant.allows_socials ? ["closed", "change", "extra", "social"] : ["closed", "change", "extra"];

  const payload = useCallback(
    () => ({
      kind,
      date: form.date,
      end_date: kind === "closed" ? form.end_date || null : null,
      start: kind === "closed" ? null : form.start,
      end: kind === "closed" ? null : form.end,
      replaces: editing?.id ?? null,
    }),
    [kind, form.date, form.end_date, form.start, form.end, editing],
  );

  useEffect(() => {
    if (!kind || !form.date) {
      setCheck({ state: "idle" });
      return;
    }
    let stale = false;
    setCheck({ state: "checking" });
    const t = setTimeout(async () => {
      const r = await portalCall({ action: "check", session, ...payload() });
      if (stale) return;
      if (r.state === "signed_out") return onSignedOut();
      if (r.ok) setCheck({ state: "ok", shortNotice: !!r.short_notice, regular: r.regular_hours ?? [] });
      else setCheck({ state: "no", reason: r.reason });
    }, 400);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [kind, form.date, form.end_date, form.start, form.end, session, payload, onSignedOut]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const pickKind = (k: RequestKind) => {
    setKind(k);
    setError(null);
    setForm((f) => ({ ...f, end_date: "", ...(k === "social" ? { start: "19:00", end: "23:00" } : {}) }));
  };

  const canSubmit =
    !dash.preview &&
    check.state === "ok" &&
    form.contact_name.trim() !== "" &&
    (kind !== "social" || form.event_name.trim() !== "") &&
    !submitting;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !kind) return;
    setSubmitting(true);
    setError(null);
    const r: PortalResponse = await portalCall({
      action: "submit",
      session,
      ...payload(),
      event_name: kind === "social" ? form.event_name : null,
      guests: kind === "social" ? form.guests || null : null,
      contact_name: form.contact_name,
      contact_phone: form.contact_phone,
      notes: form.notes,
    });
    setSubmitting(false);
    if (r.state === "signed_out") return onSignedOut();
    if (r.ok && r.state === "submitted") {
      setSent(true);
      setKind("");
      setForm(defaults());
      onDone();
      return;
    }
    if (r.state === "refused") {
      setCheck({ state: "no", reason: r.reason });
      setError(portalReasonText(r.reason?.code, lang) ?? reasonText(r.reason, lang));
      return;
    }
    setError(r.state === "busy" ? T.busy[lang] : T.failed[lang]);
  };

  const endsNextDay = kind !== "closed" && kind !== "social" && form.end <= form.start;
  const notice = kind === "social" ? 14 : 30;
  const minDate = new Date(Date.parse(`${dash.today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const select = "w-full h-10 rounded-md border bg-background px-3";

  return (
    <Card className="p-5 scroll-mt-4" ref={topRef}>
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-4">
        <div>
          <h2 className="text-lg font-semibold">{editing ? L.editRequest[lang] : L.newRequest[lang]}</h2>
          {editing && <p className="text-sm text-muted-foreground">{L.editHelp[lang]}</p>}
        </div>
        {editing && (
          <Button variant="outline" size="sm" className="self-start shrink-0" onClick={onCancelEdit}>
            {L.cancelEdit[lang]}
          </Button>
        )}
      </div>

      {sent && !editing && !kind && (
        <div className="mb-4 rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800">
          <p className="font-medium">{T.sentTitle[lang]}</p>
          <p>{T.sentBody[lang]}</p>
        </div>
      )}

      <form onSubmit={submit} className="space-y-6">
        <fieldset className="space-y-2">
          <legend className="font-medium mb-2">{T.what[lang].replace(/^2\. /, "")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {kinds.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => pickKind(k)}
                aria-pressed={kind === k}
                className={`rounded-md border px-4 py-3 text-left transition-colors ${kind === k ? "border-primary bg-primary/10" : "hover:bg-muted"}`}
              >
                <span className="block font-medium">{KIND_TEXT[k][lang].title}</span>
                <span className="block text-sm text-muted-foreground">{KIND_TEXT[k][lang].help}</span>
              </button>
            ))}
          </div>
        </fieldset>

        {kind && (
          <fieldset className="space-y-4">
            <legend className="font-medium mb-2">{T.details[lang].replace(/^3\. /, "")}</legend>
            <div className="rounded-md bg-muted/50 p-3 text-sm space-y-1">
              {kind === "social" ? (
                <ul className="list-disc pl-5 space-y-1">
                  {T.socialRules[lang].map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              ) : (
                <p>{T.noticeHours[lang]}</p>
              )}
              <p className="text-muted-foreground">{T.onlyRequest[lang]}</p>
            </div>

            {kind === "closed" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="date">{T.firstDay[lang]}</Label>
                  <Input id="date" type="date" min={minDate} value={form.date} onChange={set("date")} required />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="end_date">{T.lastDay[lang]}</Label>
                  <Input id="end_date" type="date" min={form.date || minDate} value={form.end_date} onChange={set("end_date")} />
                </div>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1 sm:col-span-3">
                  <Label htmlFor="date">{T.date[lang]}</Label>
                  <Input id="date" type="date" min={minDate} value={form.date} onChange={set("date")} required />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="start">{kind === "social" ? T.startSocial[lang] : T.start[lang]}</Label>
                  <select id="start" className={select} value={form.start} onChange={set("start")}>
                    {TIME_OPTIONS.map((t) => (
                      <option key={t} value={t}>{timeLabel(t, lang)}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="end">{kind === "social" ? T.endSocial[lang] : T.end[lang]}</Label>
                  <select id="end" className={select} value={form.end} onChange={set("end")}>
                    {endTimeOptions(kind, form.start, form.end).map((t) => (
                      <option key={t} value={t}>{timeLabel(t, lang)}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end text-sm text-muted-foreground">{endsNextDay ? T.pastMidnight[lang] : ""}</div>
              </div>
            )}

            {form.date && (
              <div className="text-sm space-y-2" aria-live="polite">
                {check.state === "checking" && (
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" /> {T.checking[lang]}
                  </span>
                )}
                {check.state === "ok" && (
                  <>
                    {kind !== "social" && (
                      <div>
                        {check.regular.length > 0 ? (
                          <>
                            <p className="font-medium">{T.regularThen[lang]}</p>
                            <ul className="list-disc pl-5">
                              {check.regular.map((s) => (
                                <li key={`${s.date}-${s.start}`}>{spanLabel(s, lang)}</li>
                              ))}
                            </ul>
                          </>
                        ) : (
                          <p className="text-muted-foreground">{T.noRegularThen[lang]}</p>
                        )}
                      </div>
                    )}
                    <span className="flex items-center gap-2 text-green-700">
                      <CalendarCheck className="h-4 w-4" /> {T.open[lang]}
                    </span>
                    {check.shortNotice && (
                      <span className="flex items-start gap-2 text-amber-700">
                        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                        {T.shortNotice[lang].replace("{n}", String(notice))}
                      </span>
                    )}
                  </>
                )}
                {check.state === "no" && (
                  <span className="flex items-start gap-2 text-red-700">
                    <XCircle className="h-4 w-4 mt-0.5 shrink-0" />
                    {portalReasonText(check.reason?.code, lang) ?? reasonText(check.reason, lang)}
                  </span>
                )}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              {kind === "social" && (
                <>
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor="event_name">{T.eventName[lang]}</Label>
                    <Input id="event_name" maxLength={120} value={form.event_name} onChange={set("event_name")} required />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor="guests">{T.guests[lang]}</Label>
                    <Input id="guests" type="number" min={1} max={500} value={form.guests} onChange={set("guests")} />
                  </div>
                </>
              )}
              <div className="space-y-1">
                <Label htmlFor="contact_name">{T.yourName[lang]}</Label>
                <Input id="contact_name" maxLength={120} value={form.contact_name} onChange={set("contact_name")} required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="contact_phone">{T.phone[lang]}</Label>
                <Input id="contact_phone" type="tel" maxLength={40} value={form.contact_phone} onChange={set("contact_phone")} />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="notes">{T.notes[lang]}</Label>
                <Textarea
                  id="notes"
                  maxLength={1000}
                  value={form.notes}
                  onChange={set("notes")}
                  placeholder={kind === "social" ? T.notesSocialPh[lang] : T.notesHoursPh[lang]}
                />
              </div>
            </div>

            {error && <p className="text-sm text-red-700">{error}</p>}
            {dash.preview && <p className="text-sm text-muted-foreground">{L.previewNoActions[lang]}</p>}
            <Button type="submit" disabled={!canSubmit} className="w-full">
              {submitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              {T.send[lang]}
            </Button>
          </fieldset>
        )}
      </form>
    </Card>
  );
}

// -------------------------------------------------------------- schedule
function entryLabel(e: CalendarEntry, lang: Lang): string {
  switch (e.type) {
    case "regular":
      return L.regular[lang];
    case "closed":
      return L.approvedClosed[lang];
    case "change":
      return L.approvedChange[lang];
    case "extra":
      return L.approvedExtra[lang];
    default:
      return L.approvedSocial[lang] + (e.label ? `: ${e.label}` : "");
  }
}

function entryWhen(e: CalendarEntry, lang: Lang): string {
  if (e.type === "regular") {
    return spanLabel({ date: e.date, start: e.start ?? "", end: e.end ?? "", all_day: e.all_day }, lang) +
      (e.ends_next_day ? (lang === "es" ? " (día siguiente)" : " (next day)") : "");
  }
  return requestWhen(
    { kind: e.type, start_date: e.date, end_date: e.end_date, start_time: e.start, end_time: e.end, ends_next_day: e.ends_next_day },
    lang,
  );
}

// ------------------------------------------------------------------ page
export default function LesseeDashboard() {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const [session, setSession] = useState<{ token: string; preview: boolean } | null>(() => {
    // Admin "view as lessee" opens /lessee#preview=<token>.
    const m = typeof window !== "undefined" ? window.location.hash.match(/^#preview=([A-Za-z0-9_-]{43,128})$/) : null;
    if (m) {
      savePreview(m[1]);
      window.history.replaceState(null, "", window.location.pathname);
    }
    return readSession();
  });
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<PortalRequest | null>(null);
  const [asking, setAsking] = useState<PortalRequest | null>(null);
  const [askNote, setAskNote] = useState("");
  const [acting, setActing] = useState<string | null>(null);
  // OEV's edited wording (Admin -> Leases -> Lessee page text).
  const copyReady = useLeaseCopy();

  const setLang = (l: Lang) => {
    setLangState(l);
    setLangStored(l);
  };

  useEffect(() => {
    document.title = L.title[lang];
  }, [lang]);

  const signedOut = useCallback((ended = true) => {
    clearSession();
    setSession(null);
    setDash(null);
    setEditing(null);
    setNotice(ended ? "ended" : null);
  }, []);

  const load = useCallback(async () => {
    if (!session) return;
    const r = await portalCall<Dashboard>({ action: "dashboard", session: session.token });
    if ((r as PortalResponse).state === "signed_out") return signedOut();
    if (!r.ok) {
      setLoadError(T.failed[lang]);
      return;
    }
    setLoadError(null);
    setDash(r as Dashboard);
  }, [session, signedOut, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (action: "withdraw" | "ask_cancel", r: PortalRequest, note?: string) => {
    if (!session || !dash) return;
    if (action === "withdraw" && !window.confirm(L.withdrawConfirm[lang])) return;
    setActing(r.id);
    const res = await portalCall({ action, session: session.token, id: r.id, note: note || null });
    setActing(null);
    if (res.state === "signed_out") return signedOut();
    if (!res.ok) {
      window.alert(portalReasonText(res.reason?.code, lang) ?? T.failed[lang]);
    }
    if (action === "ask_cancel") {
      setAsking(null);
      setAskNote("");
    }
    if (editing?.id === r.id) setEditing(null);
    await load();
  };

  const sortedCalendar = useMemo(() => dash?.calendar ?? [], [dash]);

  if (!session) {
    return (
      <>
        {notice === "ended" && (
          <div className="fixed top-0 inset-x-0 z-50 bg-amber-100 text-amber-900 text-sm text-center py-2">{L.sessionEnded[lang]}</div>
        )}
        <LoginCard lang={lang} setLang={setLang} onSignedIn={() => { setNotice(null); setSession(readSession()); }} />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="bg-primary text-primary-foreground">
        <div className="container mx-auto max-w-3xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <img src={oevLogoIcon} alt="Orlando Event Venue" className="h-8 w-8 shrink-0 rounded-md bg-white object-contain p-0.5" />
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-semibold leading-tight truncate">{L.title[lang]}</h1>
              {dash && <p className="text-xs sm:text-sm text-primary-foreground/85 truncate">{dash.tenant.name}</p>}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <LangToggle lang={lang} onChange={setLang} dark />
            <Button
              variant="ghost"
              size="sm"
              className="text-primary-foreground hover:bg-white/10 hover:text-primary-foreground"
              onClick={async () => {
                if (!session.preview) await portalCall({ action: "logout", session: session.token });
                signedOut(false);
              }}
            >
              <LogOut className="h-4 w-4 sm:mr-1" />
              <span className="hidden sm:inline">{L.signOut[lang]}</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="container mx-auto max-w-3xl px-4 py-6 space-y-6">
        {session.preview && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{L.preview[lang]}</div>
        )}
        {!dash || !copyReady ? (
          loadError ? (
            <Card className="p-6 space-y-3">
              <p>{loadError}</p>
              <Button variant="outline" onClick={() => void load()}>{lang === "es" ? "Reintentar" : "Try again"}</Button>
            </Card>
          ) : (
            <div className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> {T.loading[lang]}
            </div>
          )
        ) : (
          <>
            {dash.contact && (
              <p className="text-sm text-muted-foreground">{fill(L.signedInAs[lang], { name: dash.contact.name })}</p>
            )}

            <Card className="p-5">
              <h2 className="text-lg font-semibold">{L.schedule[lang]}</h2>
              <p className="text-sm text-muted-foreground mb-3">{L.scheduleHelp[lang]}</p>
              {sortedCalendar.length === 0 ? (
                <p className="text-sm text-muted-foreground">{L.noSchedule[lang]}</p>
              ) : (
                <ul className="divide-y">
                  {sortedCalendar.map((e) => (
                    <li key={`${e.type}-${e.date}-${e.start}-${e.request_id ?? ""}`} className="py-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>{entryWhen(e, lang)}</span>
                      <Badge variant={e.type === "regular" ? "outline" : e.type === "closed" ? "secondary" : "default"}>
                        {entryLabel(e, lang)}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="p-5">
              <h2 className="text-lg font-semibold mb-3">{L.requests[lang]}</h2>
              {dash.requests.length === 0 ? (
                <p className="text-sm text-muted-foreground">{L.noRequests[lang]}</p>
              ) : (
                <ul className="divide-y">
                  {dash.requests.map((r) => {
                    const can = requestActions(r, dash.today);
                    return (
                      <li key={r.id} className="py-3 space-y-2 text-sm">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-0.5">
                            <p>
                              <span className="font-medium">{KIND_TEXT[r.kind][lang].title}</span>
                              {" · "}
                              {requestWhen(
                                { kind: r.kind, start_date: r.date, end_date: r.end_date, start_time: r.start, end_time: r.end, ends_next_day: r.ends_next_day },
                                lang,
                              )}
                            </p>
                            {(r.event_name || r.notes) && (
                              <p className="text-muted-foreground">{[r.event_name, r.notes].filter(Boolean).join(" · ")}</p>
                            )}
                            <p className="text-xs text-muted-foreground">{fill(L.sentBy[lang], { name: r.contact_name })} · {dayLabel(r.created_at.slice(0, 10), lang)}</p>
                            {r.decision_note && !r.withdrawn && (
                              <p className="text-xs">{fill(L.noteFromOev[lang], { note: r.decision_note })}</p>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {r.short_notice && r.status === "pending" && <Badge variant="outline">{L.shortNotice[lang]}</Badge>}
                            {r.cancel_requested && r.status === "approved" && <Badge variant="outline">{L.cancelAskedBadge[lang]}</Badge>}
                            <Badge variant={r.status === "approved" ? "default" : r.status === "pending" ? "secondary" : "outline"}>
                              {r.withdrawn ? L.withdrawnBadge[lang] : STATUS_TEXT[r.status][lang]}
                            </Badge>
                          </div>
                        </div>
                        {!dash.preview && (can.edit || can.withdraw || can.askCancel) && (
                          <div className="flex flex-wrap gap-2">
                            {can.edit && (
                              <Button size="sm" variant="outline" disabled={acting === r.id} onClick={() => setEditing(r)}>
                                {L.change[lang]}
                              </Button>
                            )}
                            {can.withdraw && (
                              <Button size="sm" variant="outline" disabled={acting === r.id} onClick={() => void act("withdraw", r)}>
                                {L.withdraw[lang]}
                              </Button>
                            )}
                            {can.askCancel && (
                              <Button size="sm" variant="outline" disabled={acting === r.id} onClick={() => { setAsking(r); setAskNote(""); }}>
                                {L.askCancel[lang]}
                              </Button>
                            )}
                          </div>
                        )}
                        {asking?.id === r.id && (
                          <div className="rounded-md border p-3 space-y-2">
                            <p className="font-medium">{L.askCancelTitle[lang]}</p>
                            <p className="text-muted-foreground">{L.askCancelHelp[lang]}</p>
                            <Label htmlFor={`note-${r.id}`}>{L.askCancelNote[lang]}</Label>
                            <Textarea id={`note-${r.id}`} maxLength={500} value={askNote} onChange={(e) => setAskNote(e.target.value)} />
                            <div className="flex gap-2">
                              <Button size="sm" disabled={acting === r.id} onClick={() => void act("ask_cancel", r, askNote)}>
                                {acting === r.id && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                                {L.askCancelSend[lang]}
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>{L.close[lang]}</Button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>

            <RequestForm
              lang={lang}
              session={session.token}
              dash={dash}
              editing={editing}
              onDone={() => {
                setEditing(null);
                void load();
              }}
              onCancelEdit={() => setEditing(null)}
              onSignedOut={signedOut}
            />
          </>
        )}
      </main>
    </div>
  );
}
