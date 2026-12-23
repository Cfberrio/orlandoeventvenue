import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { AlertTriangle, Check, Loader2, Pencil, Plus, X } from "lucide-react";
import { formatSocialDate, formatSocialTime } from "@/lib/leaseSocial";
import type { ChargePrefill } from "@/components/admin/leases/HoursRequestsSection";
import { approvedMessage, sendInvoice, voidRequestInvoices } from "@/lib/leaseBilling";
import ApproveRequestDialog, { type RequestToApprove } from "./ApproveRequestDialog";
import RequestChargeLine from "./RequestChargeLine";
import { LesseeBadges, LesseeRequestExtras } from "./LesseeRequestExtras";
import EditLeaseRequestDialog, { type EditableRequest } from "./EditLeaseRequestDialog";

// Events ("socials" in the tables) of a lease tenant (ClickUp 1dfqjx70rt4), inside the Requests tab.
// Requests arrive through the lessee request link (Leases page). A pending request is on
// no calendar; approve puts it on the calendar, decline or cancel keeps or takes
// it off. Approving goes through approve_lease_request (calendar + charge +
// invoice), the rest through decide_lease_social_request, so status and calendar
// never drift; then lease-social-decision-email tells the tenant.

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
  short_notice?: boolean;
  portal_session_id?: string | null;
  withdrawn_at?: string | null;
  cancel_requested_at?: string | null;
  cancel_request_note?: string | null;
  outside_calendars?: "done" | "undone" | null;
  edited_at?: string | null;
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

export default function SocialsTab({
  tenantId,
  onAddCharge,
}: {
  tenantId: string;
  onAddCharge?: (prefill: ChargePrefill) => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditableRequest | null>(null);
  const [approving, setApproving] = useState<RequestToApprove | null>(null);

  const key = ["lease-socials", tenantId];
  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const requests = await db
        .from("lease_social_requests")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("event_date", { ascending: true })
        .order("start_time", { ascending: true });
      if (requests.error) throw requests.error;
      return { requests: (requests.data ?? []) as SocialRow[] };
    },
  });

  const reload = async () => {
    await queryClient.invalidateQueries({ queryKey: key });
    await queryClient.invalidateQueries({ queryKey: ["lease-pending-requests"] });
    // Approving adds the charge and its invoice.
    await queryClient.invalidateQueries({ queryKey: ["lease-tenant", tenantId] });
    await queryClient.invalidateQueries({ queryKey: ["lease-tenants"] });
  };

  const decide = async (row: SocialRow, decision: "declined" | "cancelled") => {
    const verb = decision === "declined" ? "Decline" : "Cancel";
    const answer = window.prompt(
      `${verb} "${row.event_name}"? The tenant gets an email${decision === "cancelled" ? " and an unpaid invoice for it is voided" : ""}. Optional note for them (leave empty for none):`,
      "",
    );
    if (answer === null) return;
    const note = answer.trim() || null;
    setBusy(row.id);
    const { error } = await db.rpc("decide_lease_social_request", { p_id: row.id, p_decision: decision, p_note: note });
    if (error) {
      setBusy(null);
      toast({ title: `Could not ${verb.toLowerCase()}`, description: error.message, variant: "destructive" });
      return;
    }
    const byHand = decision === "cancelled" ? await voidRequestInvoices("event", row.id) : [];
    // The decision is saved; the email is a separate step that can be retried.
    const { data: sent, error: mailError } = await supabase.functions.invoke("lease-social-decision-email", {
      body: { request_id: row.id },
    });
    setBusy(null);
    if (mailError || !sent?.ok) {
      toast({
        title: `${decision === "declined" ? "Declined" : "Cancelled"}, but the email did not go out`,
        description: ["Use Resend email on this request, or tell the tenant in the group.", ...byHand].join(" "),
        variant: "destructive",
      });
    } else {
      toast({
        title: decision === "declined" ? "Declined" : "Cancelled",
        description: ["The tenant got an email.", ...byHand].join(" "),
        variant: byHand.length ? "destructive" : "default",
      });
    }
    await reload();
  };

  // The approval, its charge and its invoice are saved together; the two emails
  // are separate steps, each with its own retry button on the request.
  const afterApprove: React.ComponentProps<typeof ApproveRequestDialog>["onApproved"] = async (req, invoice) => {
    const { data: sent, error: mailError } = await supabase.functions.invoke("lease-social-decision-email", {
      body: { request_id: req.id },
    });
    const invoiceSent = invoice ? await sendInvoice(invoice.id) : true;
    toast(approvedMessage(!mailError && !!sent?.ok, invoice, invoiceSent));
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

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading events…
      </div>
    );
  }

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const upcoming = (data?.requests ?? []).filter((r) => r.event_date >= today);
  const past = (data?.requests ?? []).filter((r) => r.event_date < today);

  return (
    <div className="space-y-4">
      <EditLeaseRequestDialog request={editing} onClose={() => setEditing(null)} onSaved={reload} />
      <ApproveRequestDialog request={approving} onClose={() => setApproving(null)} onApproved={afterApprove} />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Events ({upcoming.length})</CardTitle>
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
                    <span className="flex items-center gap-1.5">
                      {r.short_notice && (
                        <Badge variant="destructive" className="gap-1">
                          <AlertTriangle className="h-3 w-3" /> Under 14 days
                        </Badge>
                      )}
                      <LesseeBadges row={r} />
                      <Badge variant={STATUS_VARIANT[r.status]}>{r.withdrawn_at ? "withdrawn" : r.status}</Badge>
                    </span>
                  </div>
                  <div className="text-muted-foreground">
                    {r.contact_name}
                    {r.contact_phone ? ` · ${r.contact_phone}` : ""}
                    {r.expected_guests ? ` · ${r.expected_guests} guests` : ""}
                    {` · requested ${new Date(r.created_at).toLocaleDateString("en-US")}`}
                    {r.edited_at ? ` · edited by OEV ${new Date(r.edited_at).toLocaleDateString("en-US")}` : ""}
                  </div>
                  {r.notes && <div className="whitespace-pre-wrap">{r.notes}</div>}
                  {r.status === "pending" && (
                    <div className="text-muted-foreground">Not on the calendar until you approve it.</div>
                  )}
                  {(r.status === "approved" || r.status === "cancelled") && (
                    <RequestChargeLine tenantId={tenantId} kind="event" id={r.id} cancelled={r.status === "cancelled"} />
                  )}
                  <LesseeRequestExtras kind="social" id={r.id} row={r} onChanged={reload} />
                  {r.status !== "pending" && !r.withdrawn_at && (
                    <div className="text-muted-foreground">
                      {r.decision_email_sent_at
                        ? `Tenant emailed ${new Date(r.decision_email_sent_at).toLocaleString("en-US")}`
                        : "Tenant not emailed yet"}
                      {r.decision_note ? ` · Note: ${r.decision_note}` : ""}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {r.status === "pending" && (
                      <>
                        <Button size="sm" onClick={() =>
                            setApproving({
                              kind: "event",
                              id: r.id,
                              title: `${r.event_name}, ${formatSocialDate(r.event_date)}, ${formatSocialTime(r.start_time)} to ${formatSocialTime(r.end_time)}`,
                              billable: true,
                            })
                          } disabled={busy === r.id}>
                          <Check className="h-4 w-4 mr-1" /> Approve
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => decide(r, "declined")} disabled={busy === r.id}>
                          <X className="h-4 w-4 mr-1" /> Decline
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy === r.id}
                          onClick={() =>
                            setEditing({
                              table: "social",
                              id: r.id,
                              kind: "social",
                              date: r.event_date,
                              end_date: r.event_date,
                              start: r.start_time,
                              end: r.end_time,
                              event_name: r.event_name,
                              guests: r.expected_guests,
                              notes: r.notes,
                              contact_name: r.contact_name,
                              contact_phone: r.contact_phone,
                            })
                          }
                        >
                          <Pencil className="h-4 w-4 mr-1" /> Edit
                        </Button>
                      </>
                    )}
                    {r.status === "approved" && (
                      <Button size="sm" variant="outline" onClick={() => decide(r, "cancelled")} disabled={busy === r.id}>
                        <X className="h-4 w-4 mr-1" /> Cancel
                      </Button>
                    )}
                    {r.status === "approved" && onAddCharge && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          onAddCharge({
                            charge_type: "cleaning",
                            charge_date: r.event_date,
                            description: `Event cleaning ${r.event_date}: ${r.event_name}`,
                            quantity: 1,
                          })
                        }
                      >
                        <Plus className="h-4 w-4 mr-1" /> Add charge
                      </Button>
                    )}
                    {r.status !== "pending" && !r.withdrawn_at && !r.decision_email_sent_at && (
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
                  <Badge variant={STATUS_VARIANT[r.status]}>{r.withdrawn_at ? "withdrawn" : r.status}</Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
