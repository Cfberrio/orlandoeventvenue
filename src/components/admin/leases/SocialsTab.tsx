import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { Check, Copy, Link2, Loader2, X } from "lucide-react";
import { formatSocialDate, formatSocialTime, hashSocialToken, newSocialToken, socialLinkUrl } from "@/lib/leaseSocial";

// Socials tab of a lease tenant (ClickUp 1dfqjx70rt4): the tenant's private
// request link and the requests that came through it. A pending request is on
// no calendar; approve puts it on the calendar, decline or cancel keeps or takes
// it off. Every change goes through decide_lease_social_request so status and
// calendar never drift; then lease-social-decision-email tells the tenant.

interface SocialRow {
  id: string;
  event_date: string;
  start_time: string;
  end_time: string;
  ends_next_day: boolean;
  event_name: string;
  expected_guests: number | null;
  contact_name: string;
  contact_phone: string | null;
  notes: string | null;
  status: "pending" | "approved" | "declined" | "cancelled";
  created_at: string;
  decided_at: string | null;
  decision_note: string | null;
  decision_email_sent_at: string | null;
}

interface LinkRow {
  id: string;
  created_at: string;
}

// The generated tables do not know these yet; same pattern as leaseTable().
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

const STATUS_VARIANT: Record<SocialRow["status"], "default" | "secondary" | "outline" | "destructive"> = {
  pending: "secondary",
  approved: "default",
  declined: "outline",
  cancelled: "outline",
};

export default function SocialsTab({ tenantId }: { tenantId: string }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [newLink, setNewLink] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const key = ["lease-socials", tenantId];
  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const [links, requests] = await Promise.all([
        db.from("lease_social_links").select("id, created_at").eq("tenant_id", tenantId).eq("active", true),
        db
          .from("lease_social_requests")
          .select("*")
          .eq("tenant_id", tenantId)
          .order("event_date", { ascending: true })
          .order("start_time", { ascending: true }),
      ]);
      if (links.error) throw links.error;
      if (requests.error) throw requests.error;
      return { link: (links.data?.[0] ?? null) as LinkRow | null, requests: (requests.data ?? []) as SocialRow[] };
    },
  });

  const reload = () => queryClient.invalidateQueries({ queryKey: key });

  const makeLink = async () => {
    if (data?.link && !window.confirm("Make a new link? The current link stops working right away.")) return;
    setBusy("link");
    try {
      const token = newSocialToken();
      const hash = await hashSocialToken(token);
      const { error } = await db.rpc("rotate_lease_social_link", { p_tenant: tenantId, p_token_hash: hash });
      if (error) throw error;
      setNewLink(socialLinkUrl(token));
      await reload();
    } catch (e) {
      toast({ title: "Could not make the link", description: (e as Error).message, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const decide = async (row: SocialRow, decision: "approved" | "declined" | "cancelled") => {
    const verb = decision === "approved" ? "Approve" : decision === "declined" ? "Decline" : "Cancel";
    let note: string | null = null;
    if (decision !== "approved") {
      const answer = window.prompt(
        `${verb} "${row.event_name}"? The tenant gets an email. Optional note for them (leave empty for none):`,
        "",
      );
      if (answer === null) return;
      note = answer.trim() || null;
    }
    setBusy(row.id);
    const { error } = await db.rpc("decide_lease_social_request", { p_id: row.id, p_decision: decision, p_note: note });
    if (error) {
      setBusy(null);
      toast({ title: `Could not ${verb.toLowerCase()}`, description: error.message, variant: "destructive" });
      return;
    }
    // The decision is saved; the email is a separate step that can be retried.
    const { data: sent, error: mailError } = await supabase.functions.invoke("lease-social-decision-email", {
      body: { request_id: row.id },
    });
    setBusy(null);
    if (mailError || !sent?.ok) {
      toast({
        title: `${verb}d, but the email did not go out`,
        description: "Use Resend email on this request, or tell the tenant in the group.",
        variant: "destructive",
      });
    } else {
      toast({
        title: `${verb}d`,
        description: decision === "approved" ? "On the calendar. The tenant got an email." : "The tenant got an email.",
      });
    }
    await reload();
  };

  const resendEmail = async (row: SocialRow) => {
    setBusy(row.id);
    const { data: sent, error } = await supabase.functions.invoke("lease-social-decision-email", {
      body: { request_id: row.id },
    });
    setBusy(null);
    if (error || !sent?.ok) {
      toast({ title: "Email not sent", description: error?.message ?? sent?.error ?? "", variant: "destructive" });
    } else {
      toast({ title: sent.skipped ? "Already sent" : "Email sent" });
    }
    await reload();
  };

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    toast({ title: "Copied" });
  };

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading socials…
      </div>
    );
  }

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const upcoming = (data?.requests ?? []).filter((r) => r.event_date >= today);
  const past = (data?.requests ?? []).filter((r) => r.event_date < today);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Social request link</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            The tenant requests socials here. The page refuses dates under 14 days, Sundays before 7 PM, third
            Thursdays 7 to 9 PM and anything already booked. A request is PENDING: it is on no calendar and blocks
            nothing. You get an email at orlandoeventvenue@gmail.com. Approve puts it on the calendar; the tenant gets
            an email when you approve or decline.
          </p>
          {newLink ? (
            <div className="space-y-2">
              <p className="font-medium">Copy it now. For safety it is shown only once.</p>
              <div className="flex gap-2">
                <Input readOnly value={newLink} onFocus={(e) => e.currentTarget.select()} />
                <Button variant="outline" onClick={() => copy(newLink)}>
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ) : data?.link ? (
            <p>
              A link is active (made {new Date(data.link.created_at).toLocaleDateString("en-US")}). If it got lost,
              make a new one: the old one stops working.
            </p>
          ) : (
            <p>No link yet.</p>
          )}
          <Button variant={data?.link ? "outline" : "default"} onClick={makeLink} disabled={busy === "link"}>
            {busy === "link" ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Link2 className="h-4 w-4 mr-2" />}
            {data?.link ? "Make a new link" : "Make link"}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Upcoming socials ({upcoming.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {upcoming.length === 0 ? (
            <p className="text-sm text-muted-foreground">No requests yet.</p>
          ) : (
            <ul className="divide-y">
              {upcoming.map((r) => (
                <li key={r.id} className="py-3 space-y-1 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">
                      {formatSocialDate(r.event_date)}, {formatSocialTime(r.start_time)} to {formatSocialTime(r.end_time)}
                      {r.ends_next_day ? " (next day)" : ""} · {r.event_name}
                    </span>
                    <Badge variant={STATUS_VARIANT[r.status]}>{r.status}</Badge>
                  </div>
                  <div className="text-muted-foreground">
                    {r.contact_name}
                    {r.contact_phone ? ` · ${r.contact_phone}` : ""}
                    {r.expected_guests ? ` · ${r.expected_guests} guests` : ""}
                    {` · requested ${new Date(r.created_at).toLocaleDateString("en-US")}`}
                  </div>
                  {r.notes && <div className="whitespace-pre-wrap">{r.notes}</div>}
                  {r.status === "pending" && (
                    <div className="text-muted-foreground">Not on the calendar until you approve it.</div>
                  )}
                  {r.status !== "pending" && (
                    <div className="text-muted-foreground">
                      {r.decision_email_sent_at
                        ? `Tenant emailed ${new Date(r.decision_email_sent_at).toLocaleString("en-US")}`
                        : "Tenant not emailed yet"}
                      {r.decision_note ? ` · Note: ${r.decision_note}` : ""}
                    </div>
                  )}
                  <div className="flex gap-2 pt-1">
                    {r.status === "pending" && (
                      <>
                        <Button size="sm" onClick={() => decide(r, "approved")} disabled={busy === r.id}>
                          <Check className="h-4 w-4 mr-1" /> Approve
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => decide(r, "declined")} disabled={busy === r.id}>
                          <X className="h-4 w-4 mr-1" /> Decline
                        </Button>
                      </>
                    )}
                    {r.status === "approved" && (
                      <Button size="sm" variant="outline" onClick={() => decide(r, "cancelled")} disabled={busy === r.id}>
                        <X className="h-4 w-4 mr-1" /> Cancel
                      </Button>
                    )}
                    {r.status !== "pending" && !r.decision_email_sent_at && (
                      <Button size="sm" variant="outline" onClick={() => resendEmail(r)} disabled={busy === r.id}>
                        Resend email
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {past.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Past ({past.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {past.map((r) => (
                <li key={r.id} className="py-2 flex justify-between gap-2">
                  <span>
                    {formatSocialDate(r.event_date)} · {r.event_name}
                  </span>
                  <Badge variant={STATUS_VARIANT[r.status]}>{r.status}</Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
