import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import Navigation from "@/components/Navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, CalendarCheck, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  KIND_TEXT,
  LANG_LABEL,
  STATUS_TEXT,
  T,
  TIME_OPTIONS,
  endTimeOptions,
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

// Lessee request link: orlandoeventvenue.org/requests/<token> (one link for
// every lessee) and the older /social/<token> (one tenant). ClickUp 1dfqjx70y2r
// + 1dfqjx70rt4. Every rule is enforced by the lease-request edge function and
// the database; this page only explains and collects, in English or Spanish.

interface Tenant {
  id: string;
  name: string;
  allows_socials: boolean;
}

interface UpcomingRow {
  id: string;
  kind: RequestKind;
  date: string;
  end_date: string;
  start: string | null;
  end: string | null;
  ends_next_day: boolean;
  label: string | null;
  status: keyof typeof STATUS_TEXT;
}

interface ApiResponse {
  ok?: boolean;
  state?: string;
  mode?: "general" | "tenant";
  tenants?: Tenant[];
  today?: string;
  requests?: UpcomingRow[];
  reason?: ReasonCode;
  short_notice?: boolean;
  regular_hours?: HoursSpan[];
}

async function callApi(body: Record<string, unknown>): Promise<ApiResponse> {
  const { data, error } = await supabase.functions.invoke<ApiResponse>("lease-request", { body });
  if (error) {
    const status = (error as { context?: { status?: number } }).context?.status;
    return { ok: false, state: status === 429 ? "busy" : status === 400 ? "bad_request" : "error" };
  }
  return data ?? { ok: false, state: "error" };
}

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

export default function LeaseRequest() {
  const { token = "" } = useParams<{ token: string }>();
  const [lang, setLangState] = useState<Lang>(initialLang);
  const [info, setInfo] = useState<ApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [tenantId, setTenantId] = useState<string>("");
  const [kind, setKind] = useState<RequestKind | "">("");
  const [form, setForm] = useState(EMPTY_FORM);
  const [check, setCheck] = useState<CheckState>({ state: "idle" });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // OEV's edited wording (Admin -> Leases -> Lessee page text).
  const copyReady = useLeaseCopy();

  const setLang = (l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem("oev-lease-request-lang", l);
    } catch {
      // private mode
    }
  };

  const loadInfo = useCallback(async () => {
    const r = await callApi({ action: "info", token });
    setInfo(r);
    if (r.ok && r.mode === "tenant" && r.tenants?.length === 1) setTenantId(r.tenants[0].id);
    setLoading(false);
  }, [token]);

  useEffect(() => {
    void loadInfo();
  }, [loadInfo]);

  const tenant = useMemo(() => info?.tenants?.find((t) => t.id === tenantId) ?? null, [info, tenantId]);
  const kinds: RequestKind[] = tenant?.allows_socials ? ["closed", "change", "extra", "social"] : ["closed", "change", "extra"];

  // Ask the server whenever the request changes, so a refusal shows before the
  // form is filled in.
  useEffect(() => {
    if (!info?.ok || !tenantId || !kind || !form.date) {
      setCheck({ state: "idle" });
      return;
    }
    let stale = false;
    setCheck({ state: "checking" });
    const t = setTimeout(async () => {
      const r = await callApi({
        action: "check",
        token,
        tenant_id: tenantId,
        kind,
        date: form.date,
        end_date: kind === "closed" ? form.end_date || null : null,
        start: kind === "closed" ? null : form.start,
        end: kind === "closed" ? null : form.end,
      });
      if (stale) return;
      if (r.ok) setCheck({ state: "ok", shortNotice: !!r.short_notice, regular: r.regular_hours ?? [] });
      else setCheck({ state: "no", reason: r.reason });
    }, 400);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [info?.ok, token, tenantId, kind, form.date, form.end_date, form.start, form.end]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const pickKind = (k: RequestKind) => {
    setKind(k);
    setError(null);
    setForm((f) => ({
      ...f,
      end_date: "",
      ...(k === "social" ? { start: "19:00", end: "23:00" } : {}),
    }));
  };

  const canSubmit =
    check.state === "ok" &&
    form.contact_name.trim() !== "" &&
    (kind !== "social" || form.event_name.trim() !== "") &&
    !submitting;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !kind) return;
    setSubmitting(true);
    setError(null);
    const r = await callApi({
      action: "submit",
      token,
      tenant_id: tenantId,
      kind,
      date: form.date,
      end_date: kind === "closed" ? form.end_date || null : null,
      start: kind === "closed" ? null : form.start,
      end: kind === "closed" ? null : form.end,
      event_name: kind === "social" ? form.event_name : null,
      guests: kind === "social" ? form.guests || null : null,
      contact_name: form.contact_name,
      contact_phone: form.contact_phone,
      notes: form.notes,
    });
    setSubmitting(false);
    if (r.ok && r.state === "submitted") {
      setSubmitted(true);
      if (info?.mode === "tenant") void loadInfo();
      return;
    }
    if (r.state === "refused") {
      setCheck({ state: "no", reason: r.reason });
      setError(reasonText(r.reason, lang));
      return;
    }
    setError(r.state === "busy" ? T.busy[lang] : T.failed[lang]);
  };

  const startOver = () => {
    setSubmitted(false);
    setKind("");
    setForm((f) => ({ ...EMPTY_FORM, contact_name: f.contact_name, contact_phone: f.contact_phone }));
    setCheck({ state: "idle" });
  };

  const endsNextDay = kind !== "closed" && kind !== "social" && form.end <= form.start;
  const notice = kind === "social" ? 14 : 30;
  const minDate = info?.today
    ? new Date(Date.parse(`${info.today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    : undefined;
  const select = "w-full h-10 rounded-md border bg-background px-3";

  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-accent/10">
      <Navigation />
      <main className="container mx-auto max-w-2xl px-4 pt-28 pb-16 space-y-6">
        <div className="flex justify-end">
          <div className="inline-flex rounded-md border p-0.5 text-sm" role="group" aria-label="Language / Idioma">
            {(["en", "es"] as Lang[]).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLang(l)}
                aria-pressed={lang === l}
                className={`px-3 py-1 rounded ${lang === l ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              >
                {LANG_LABEL[l]}
              </button>
            ))}
          </div>
        </div>

        {loading || !copyReady ? (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> {T.loading[lang]}
          </div>
        ) : !info?.ok ? (
          <Card className="p-6 space-y-2">
            <h1 className="text-2xl font-semibold">{T.inactiveTitle[lang]}</h1>
            <p className="text-muted-foreground">{T.inactiveBody[lang]}</p>
          </Card>
        ) : (
          <>
            <div className="space-y-1">
              <h1 className="text-3xl font-semibold">{T.title[lang]}</h1>
              <p className="text-muted-foreground">
                {info.mode === "tenant" && tenant ? `${tenant.name} · ` : ""}
                {T.subtitle[lang]}
              </p>
            </div>

            {submitted ? (
              <Card className="p-6 space-y-3">
                <div className="flex items-center gap-2 text-green-700">
                  <CheckCircle2 className="h-5 w-5" />
                  <h2 className="text-xl font-semibold">{T.sentTitle[lang]}</h2>
                </div>
                <p>{T.sentBody[lang]}</p>
                <Button variant="outline" onClick={startOver}>
                  {T.another[lang]}
                </Button>
              </Card>
            ) : (
              <Card className="p-5">
                <form onSubmit={submit} className="space-y-6">
                  {info.mode === "general" && (
                    <fieldset className="space-y-2">
                      <legend className="font-semibold mb-2">{T.who[lang]}</legend>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {(info.tenants ?? []).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              setTenantId(t.id);
                              if (kind === "social" && !t.allows_socials) setKind("");
                            }}
                            aria-pressed={tenantId === t.id}
                            className={`rounded-md border px-4 py-3 text-left font-medium transition-colors ${
                              tenantId === t.id ? "border-primary bg-primary/10" : "hover:bg-muted"
                            }`}
                          >
                            {t.name}
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  )}

                  {tenantId && (
                    <fieldset className="space-y-2">
                      <legend className="font-semibold mb-2">{info.mode === "general" ? T.what[lang] : T.what[lang].replace(/^2\. /, "1. ")}</legend>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {kinds.map((k) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => pickKind(k)}
                            aria-pressed={kind === k}
                            className={`rounded-md border px-4 py-3 text-left transition-colors ${
                              kind === k ? "border-primary bg-primary/10" : "hover:bg-muted"
                            }`}
                          >
                            <span className="block font-medium">{KIND_TEXT[k][lang].title}</span>
                            <span className="block text-sm text-muted-foreground">{KIND_TEXT[k][lang].help}</span>
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  )}

                  {tenantId && kind && (
                    <fieldset className="space-y-4">
                      <legend className="font-semibold mb-2">
                        {info.mode === "general" ? T.details[lang] : T.details[lang].replace(/^3\. /, "2. ")}
                      </legend>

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
                          <div className="flex items-end text-sm text-muted-foreground">
                            {endsNextDay ? T.pastMidnight[lang] : ""}
                          </div>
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
                              <XCircle className="h-4 w-4 mt-0.5 shrink-0" /> {reasonText(check.reason, lang)}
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
                      <Button type="submit" disabled={!canSubmit} className="w-full">
                        {submitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                        {T.send[lang]}
                      </Button>
                    </fieldset>
                  )}
                </form>
              </Card>
            )}

            {info.mode === "tenant" && (info.requests?.length ?? 0) > 0 && (
              <Card className="p-5">
                <h2 className="font-semibold mb-3">{T.upcoming[lang]}</h2>
                <ul className="divide-y">
                  {(info.requests ?? []).map((r) => (
                    <li key={r.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                      <span>
                        <span className="font-medium">{KIND_TEXT[r.kind][lang].title}</span>
                        {" · "}
                        {requestWhen(
                          {
                            kind: r.kind,
                            start_date: r.date,
                            end_date: r.end_date,
                            start_time: r.start,
                            end_time: r.end,
                            ends_next_day: r.ends_next_day,
                          },
                          lang,
                        )}
                        {r.label ? ` · ${r.label}` : ""}
                      </span>
                      <Badge variant={r.status === "approved" ? "default" : r.status === "pending" ? "secondary" : "outline"}>
                        {STATUS_TEXT[r.status][lang]}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </>
        )}
      </main>
    </div>
  );
}
