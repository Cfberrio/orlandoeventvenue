import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { ExternalLink, Loader2, LogOut } from "lucide-react";
import { newPreviewToken, sha256Hex } from "@/lib/lesseePortal";
import { openBlankTab } from "@/lib/mobile/openTab";
import { isNativePlatform } from "@/lib/mobile/platform";

// OEV Lessee Dashboard access for one lessee (ClickUp 1dfqjx71c82): who can
// sign in (every contact with an email), when they last did, a read-only
// "view as lessee", and "sign everyone out".

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

const DASHBOARD_URL = "https://orlandoeventvenue.org/lessee";

interface ContactRow {
  id: string;
  name: string;
  email: string | null;
}
interface SessionRow {
  contact_id: string | null;
  preview: boolean;
  created_at: string;
  expires_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

export default function LesseeAccessCard({ tenantId }: { tenantId: string }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const key = ["lessee-access", tenantId];

  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const [contacts, sessions, others, tenants] = await Promise.all([
        db.from("lease_contacts").select("id, name, email").eq("tenant_id", tenantId).order("created_at"),
        db
          .from("lease_portal_sessions")
          .select("contact_id, preview, created_at, expires_at, last_seen_at, revoked_at")
          .eq("tenant_id", tenantId)
          .eq("preview", false)
          .order("created_at", { ascending: false }),
        // Other lessees' contacts, to warn when one email is on two lessees:
        // sign-in only ever reaches the lessee whose contact was added first.
        db.from("lease_contacts").select("tenant_id, email").neq("tenant_id", tenantId).not("email", "is", null),
        db.from("lease_tenants").select("id, dba, legal_name"),
      ]);
      if (contacts.error) throw contacts.error;
      if (sessions.error) throw sessions.error;
      if (others.error) throw others.error;
      if (tenants.error) throw tenants.error;
      const names = new Map<string, string>(
        ((tenants.data ?? []) as { id: string; dba: string | null; legal_name: string }[]).map((t) => [
          t.id,
          t.dba || t.legal_name,
        ]),
      );
      const sharedWith = new Map<string, string[]>();
      for (const o of (others.data ?? []) as { tenant_id: string; email: string }[]) {
        const k = o.email.trim().toLowerCase();
        const list = sharedWith.get(k) ?? [];
        const n = names.get(o.tenant_id) ?? "another lessee";
        if (!list.includes(n)) list.push(n);
        sharedWith.set(k, list);
      }
      return {
        contacts: (contacts.data ?? []) as ContactRow[],
        sessions: (sessions.data ?? []) as SessionRow[],
        sharedWith,
      };
    },
  });

  const viewAsLessee = async () => {
    // Open the tab first so the browser does not block it as a popup.
    const tab = openBlankTab();
    setBusy(true);
    const token = newPreviewToken();
    const { error } = await db.rpc("lease_portal_preview", { p_tenant: tenantId, p_session_hash: await sha256Hex(token) });
    setBusy(false);
    if (error) {
      tab?.close();
      toast({ title: "Could not open the preview", description: error.message, variant: "destructive" });
      return;
    }
    // The app has no /lessee page of its own: the preview opens on the website.
    const base = isNativePlatform() ? DASHBOARD_URL : `${window.location.origin}/lessee`;
    const url = `${base}#preview=${token}`;
    if (tab) tab.location.href = url;
    else window.location.href = url;
  };

  const signOutAll = async () => {
    if (!window.confirm("Sign this lessee out on every device? They can sign in again with a new code.")) return;
    setBusy(true);
    const { data: n, error } = await db.rpc("lease_portal_sign_out_tenant", { p_tenant: tenantId });
    setBusy(false);
    if (error) {
      toast({ title: "Could not sign them out", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: `Signed out ${n ?? 0} device${n === 1 ? "" : "s"}` });
    await queryClient.invalidateQueries({ queryKey: key });
  };

  const now = Date.now();
  const lastSeen = (contactId: string) => {
    const s = (data?.sessions ?? []).filter((x) => x.contact_id === contactId);
    if (s.length === 0) return "Never signed in";
    const latest = s.reduce((a, b) => ((a.last_seen_at ?? a.created_at) > (b.last_seen_at ?? b.created_at) ? a : b));
    const active = s.some((x) => !x.revoked_at && Date.parse(x.expires_at) > now);
    return `Last seen ${new Date(latest.last_seen_at ?? latest.created_at).toLocaleString("en-US")}${active ? "" : " (signed out)"}`;
  };
  const withEmail = (data?.contacts ?? []).filter((c) => c.email);
  const without = (data?.contacts ?? []).filter((c) => !c.email);
  const activeSessions = (data?.sessions ?? []).filter((x) => !x.revoked_at && Date.parse(x.expires_at) > now).length;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">OEV Lessee Dashboard</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Each contact with an email signs in at{" "}
          <a href={DASHBOARD_URL} target="_blank" rel="noreferrer" className="underline">
            orlandoeventvenue.org/lessee
          </a>{" "}
          with a 6-digit code sent to that email. They see only this lessee's schedule and requests, and can send,
          change or withdraw requests. Nothing changes on a calendar until you approve it here. To take someone's
          access away, remove their email on the Contacts tab.
        </p>
        {isLoading ? (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : (
          <>
            {withEmail.length === 0 ? (
              <p className="text-amber-700">Nobody can sign in yet: add an email to a contact on the Contacts tab.</p>
            ) : (
              <ul className="divide-y">
                {withEmail.map((c) => (
                  <li key={c.id} className="py-1.5 flex flex-wrap justify-between gap-2">
                    <span>
                      {c.name} · {c.email}
                    </span>
                    <span className="text-muted-foreground">{lastSeen(c.id)}</span>
                    {data?.sharedWith.get((c.email ?? "").trim().toLowerCase()) && (
                      <span className="w-full text-amber-700">
                        This email is also a contact for{" "}
                        {data.sharedWith.get((c.email ?? "").trim().toLowerCase())!.join(", ")}. Signing in only reaches
                        the lessee whose contact was added first, so give each lessee its own email.
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {without.length > 0 && (
              <p className="text-muted-foreground">
                No email, so no access: {without.map((c) => c.name).join(", ")}.
              </p>
            )}
          </>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => void viewAsLessee()} disabled={busy}>
            <ExternalLink className="h-4 w-4 mr-1" /> View as lessee
          </Button>
          <Button size="sm" variant="outline" onClick={() => void signOutAll()} disabled={busy || activeSessions === 0}>
            <LogOut className="h-4 w-4 mr-1" /> Sign everyone out ({activeSessions})
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
