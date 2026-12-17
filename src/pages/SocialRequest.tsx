import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import Navigation from "@/components/Navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { CalendarCheck, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { SOCIAL_TIME_OPTIONS, formatSocialDate, formatSocialTime } from "@/lib/leaseSocial";

// Private social request link for lease tenants: orlandoeventvenue.org/social/<token>
// (ClickUp 1dfqjx70rt4). Every rule is enforced by the lease-social-request
// edge function and the database; this page only explains and collects.

interface SocialRequestRow {
  id: string;
  event_date: string;
  start_time: string;
  end_time: string;
  ends_next_day: boolean;
  event_name: string;
  status: "pending" | "approved" | "declined" | "cancelled";
}

interface SocialResponse {
  ok?: boolean;
  state?: string;
  reason?: string;
  tenant_name?: string;
  earliest_date?: string;
  requests?: SocialRequestRow[];
}

const STATUS_LABEL: Record<SocialRequestRow["status"], string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  declined: "Declined",
  cancelled: "Cancelled",
};

const RULES = [
  "Request every social at least 14 days ahead.",
  "Sundays: the earliest start is 7:00 PM.",
  "Third Thursday of every month: 7:00 to 9:00 PM is reserved.",
  "Socials start between 9:00 AM and midnight, and end by 4:00 AM if they run past midnight.",
  "Weekday socials: your team sweeps and mops the whole venue after, with your own supplies.",
  "A request holds the hours. It is confirmed only when Orlando Event Venue approves it.",
];

async function callSocial(body: Record<string, unknown>): Promise<SocialResponse> {
  const { data, error } = await supabase.functions.invoke<SocialResponse>("lease-social-request", { body });
  if (error) {
    const status = (error as { context?: { status?: number } }).context?.status;
    return { ok: false, state: status === 429 ? "busy" : status === 400 ? "bad_request" : "error" };
  }
  return data ?? { ok: false, state: "error" };
}

export default function SocialRequest() {
  const { token = "" } = useParams<{ token: string }>();
  const [info, setInfo] = useState<SocialResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({
    date: "",
    start: "19:00",
    end: "23:00",
    event_name: "",
    guests: "",
    contact_name: "",
    contact_phone: "",
    notes: "",
  });
  const [check, setCheck] = useState<{ state: "idle" | "checking" | "ok" | "no"; reason?: string }>({ state: "idle" });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadInfo = useCallback(async () => {
    const r = await callSocial({ action: "info", token });
    setInfo(r);
    setLoading(false);
  }, [token]);

  useEffect(() => {
    void loadInfo();
  }, [loadInfo]);

  // Ask the server whenever the date or times change, so a refusal shows
  // before the form is filled in.
  useEffect(() => {
    if (!form.date || !info?.ok) return;
    let stale = false;
    setCheck({ state: "checking" });
    const t = setTimeout(async () => {
      const r = await callSocial({ action: "check", token, date: form.date, start: form.start, end: form.end });
      if (stale) return;
      if (r.ok) setCheck({ state: "ok" });
      else setCheck({ state: "no", reason: r.reason ?? "Could not check that time. Please try again." });
    }, 400);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [form.date, form.start, form.end, token, info?.ok]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const endsNextDay = form.end <= form.start;
  const canSubmit =
    check.state === "ok" && form.event_name.trim() !== "" && form.contact_name.trim() !== "" && !submitting;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    const r = await callSocial({ action: "submit", token, ...form, guests: form.guests || null });
    setSubmitting(false);
    if (r.ok && r.state === "submitted") {
      setSubmitted(true);
      void loadInfo();
      return;
    }
    if (r.state === "refused") setCheck({ state: "no", reason: r.reason });
    setError(
      r.state === "busy"
        ? "Too many requests from this device. Please wait an hour or message us in the group."
        : r.reason ?? "Something went wrong. Nothing was saved. Please try again or message us in the group.",
    );
  };

  const upcoming = useMemo(() => info?.requests ?? [], [info]);

  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-accent/10">
      <Navigation />
      <main className="container mx-auto max-w-2xl px-4 pt-28 pb-16 space-y-6">
        {loading ? (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : !info?.ok ? (
          <Card className="p-6 space-y-2">
            <h1 className="text-2xl font-semibold">This link is not active</h1>
            <p className="text-muted-foreground">
              Ask Orlando Event Venue for your current social request link.
            </p>
          </Card>
        ) : (
          <>
            <div className="space-y-1">
              <h1 className="text-3xl font-semibold">Request a social</h1>
              <p className="text-muted-foreground">{info.tenant_name} at Orlando Event Venue</p>
            </div>

            <Card className="p-5">
              <h2 className="font-semibold mb-2">Before you request</h2>
              <ul className="list-disc pl-5 space-y-1 text-sm">
                {RULES.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </Card>

            {submitted ? (
              <Card className="p-6 space-y-3">
                <div className="flex items-center gap-2 text-green-700">
                  <CheckCircle2 className="h-5 w-5" />
                  <h2 className="text-xl font-semibold">Request sent</h2>
                </div>
                <p>
                  The hours are held for you. Orlando Event Venue will confirm in the group. It is not approved until
                  then.
                </p>
                <Button
                  variant="outline"
                  onClick={() => {
                    setSubmitted(false);
                    setForm((f) => ({ ...f, date: "", event_name: "", guests: "", notes: "" }));
                    setCheck({ state: "idle" });
                  }}
                >
                  Request another social
                </Button>
              </Card>
            ) : (
              <Card className="p-5">
                <form onSubmit={submit} className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="space-y-1 sm:col-span-3">
                      <Label htmlFor="date">Date</Label>
                      <Input
                        id="date"
                        type="date"
                        min={info.earliest_date}
                        value={form.date}
                        onChange={set("date")}
                        required
                      />
                      <p className="text-xs text-muted-foreground">
                        Earliest date you can request today: {info.earliest_date ? formatSocialDate(info.earliest_date) : "14 days from today"}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="start">Start (setup included)</Label>
                      <select id="start" className="w-full h-10 rounded-md border bg-background px-3" value={form.start} onChange={set("start")}>
                        {SOCIAL_TIME_OPTIONS.map((t) => (
                          <option key={t} value={t}>{formatSocialTime(t)}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="end">End (cleanup included)</Label>
                      <select id="end" className="w-full h-10 rounded-md border bg-background px-3" value={form.end} onChange={set("end")}>
                        {SOCIAL_TIME_OPTIONS.map((t) => (
                          <option key={t} value={t}>{formatSocialTime(t)}</option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-end text-sm text-muted-foreground">
                      {endsNextDay ? "Ends after midnight" : ""}
                    </div>
                  </div>

                  {form.date && (
                    <div className="text-sm" aria-live="polite">
                      {check.state === "checking" && (
                        <span className="flex items-center gap-2 text-muted-foreground">
                          <Loader2 className="h-4 w-4 animate-spin" /> Checking the calendar…
                        </span>
                      )}
                      {check.state === "ok" && (
                        <span className="flex items-center gap-2 text-green-700">
                          <CalendarCheck className="h-4 w-4" /> That time is open. Fill in the rest and send.
                        </span>
                      )}
                      {check.state === "no" && (
                        <span className="flex items-start gap-2 text-red-700">
                          <XCircle className="h-4 w-4 mt-0.5 shrink-0" /> {check.reason}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="event_name">Event name</Label>
                      <Input id="event_name" maxLength={120} value={form.event_name} onChange={set("event_name")} placeholder="Monthly social" required />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="guests">Expected guests</Label>
                      <Input id="guests" type="number" min={1} max={500} value={form.guests} onChange={set("guests")} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="contact_name">Your name</Label>
                      <Input id="contact_name" maxLength={120} value={form.contact_name} onChange={set("contact_name")} required />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="contact_phone">Phone</Label>
                      <Input id="contact_phone" type="tel" maxLength={40} value={form.contact_phone} onChange={set("contact_phone")} />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="notes">Notes (optional)</Label>
                      <Textarea id="notes" maxLength={1000} value={form.notes} onChange={set("notes")} placeholder="Ticketed or free, DJ, food, anything we should know" />
                    </div>
                  </div>

                  {error && <p className="text-sm text-red-700">{error}</p>}
                  <Button type="submit" disabled={!canSubmit} className="w-full">
                    {submitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                    Send request
                  </Button>
                </form>
              </Card>
            )}

            {upcoming.length > 0 && (
              <Card className="p-5">
                <h2 className="font-semibold mb-3">Your upcoming requests</h2>
                <ul className="divide-y">
                  {upcoming.map((r) => (
                    <li key={r.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                      <span>
                        <span className="font-medium">{formatSocialDate(r.event_date)}</span>,{" "}
                        {formatSocialTime(r.start_time)} to {formatSocialTime(r.end_time)}
                        {r.ends_next_day ? " (next day)" : ""} · {r.event_name}
                      </span>
                      <Badge variant={r.status === "approved" ? "default" : r.status === "pending" ? "secondary" : "outline"}>
                        {STATUS_LABEL[r.status]}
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
