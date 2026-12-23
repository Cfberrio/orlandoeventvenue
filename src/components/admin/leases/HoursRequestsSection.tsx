import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { AlertTriangle, Check, Loader2, Pencil, Plus, X } from "lucide-react";
import { KIND_TEXT, requestWhen, timeLabel, type HoursKind } from "@/lib/leaseRequest";
import { approvedMessage, sendInvoice, voidRequestInvoices } from "@/lib/leaseBilling";
import ApproveRequestDialog, { type RequestToApprove } from "./ApproveRequestDialog";
import RequestChargeLine from "./RequestChargeLine";
import { LesseeBadges, LesseeRequestExtras } from "./LesseeRequestExtras";
import EditLeaseRequestDialog, { type EditableRequest } from "./EditLeaseRequestDialog";

// Holiday / special hours requests of one lessee (ClickUp 1dfqjx70y2r).
// Pending = no calendar change. Approve: closed frees their regular hours,
// different hours replaces them that day, extra hours blocks the new time.
// Cancel undoes an approval (refused if the freed hours were sold since).
// Approving goes through approve_lease_request (calendar + charge + invoice),
// the rest through decide_lease_hours_request; then
// lease-hours-decision-email tells the lessee in English and Spanish.

export interface HoursRequestRow {
  id: string;
  kind: HoursKind;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  ends_next_day: boolean;
  reason: string | null;
  contact_name: string;
  contact_phone: string | null;
  short_notice: boolean;
  status: "pending" | "approved" | "declined" | "cancelled";
  released_blocks: unknown[];
  created_at: string;
  decided_at: string | null;
  decision_note: string | null;
  decision_email_sent_at: string | null;
  portal_session_id?: string | null;
  withdrawn_at?: string | null;
  cancel_requested_at?: string | null;
  cancel_request_note?: string | null;
  outside_calendars?: "done" | "undone" | null;
  edited_at?: string | null;
}

export interface ChargePrefill {
  charge_type: string;
  charge_date: string;
  description: string;
  quantity: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

const STATUS_VARIANT: Record<HoursRequestRow["status"], "default" | "secondary" | "outline"> = {
  pending: "secondary",
  approved: "default",
  declined: "outline",
  cancelled: "outline",
};

const APPROVE_EFFECT: Record<HoursKind, string> = {
  closed: "Approve frees their regular hours on these days so the website can sell them.",
  change: "Approve replaces their regular hours that day with these hours.",
  extra: "Approve blocks these hours. Their regular hours stay.",
};

/** Hours between two "HH:MM" times, past midnight when end <= start. */
function hoursBetween(start: string, end: string): number {
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  let mins = toMin(end) - toMin(start);
  if (mins <= 0) mins += 1440;
  return Math.round((mins / 60) * 100) / 100;
}

export default function HoursRequestsSection({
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

  const key = ["lease-hours-requests", tenantId];
  const { data: requests = [], isLoading } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await db
        .from("lease_hours_requests")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("start_date", { ascending: true })
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as HoursRequestRow[];
    },
  });

  const reload = async () => {
    await queryClient.invalidateQueries({ queryKey: key });
    await queryClient.invalidateQueries({ queryKey: ["lease-pending-requests"] });
    await queryClient.invalidateQueries({ queryKey: ["lease-tenant", tenantId] });
    await queryClient.invalidateQueries({ queryKey: ["lease-tenants"] });
  };

  const sendEmail = (id: string, force = false) =>
    supabase.functions.invoke("lease-hours-decision-email", { body: { request_id: id, force } });

  const decide = async (row: HoursRequestRow, decision: "declined" | "cancelled") => {
    const verb = decision === "declined" ? "Decline" : "Cancel";
    const answer = window.prompt(
      `${verb} this request? The lessee gets an email in English and Spanish${decision === "cancelled" ? ", and an unpaid invoice for it is voided" : ""}.\nOptional note for them (leave empty for none):`,
      "",
    );
    if (answer === null) return;
    const note = answer.trim() || null;

    setBusy(row.id);
    const { error } = await db.rpc("decide_lease_hours_request", { p_id: row.id, p_decision: decision, p_note: note });
    if (error) {
      setBusy(null);
      toast({ title: `Could not ${verb.toLowerCase()}`, description: error.message, variant: "destructive" });
      return;
    }
    const byHand = decision === "cancelled" ? await voidRequestInvoices("hours", row.id) : [];
    // The decision is saved; the email is a separate step that can be retried.
    const { data: sent, error: mailError } = await sendEmail(row.id);
    setBusy(null);
    const done = decision === "declined" ? "Declined" : "Cancelled";
    const todo = [
      ...byHand,
      ...(decision === "declined" ? [] : ["Then do the by-hand step shown on the request (Peerspace + Google Calendar)."]),
    ];
    if (mailError || !sent?.ok) {
      toast({
        title: `${done}, but the email did not go out`,
        description: ["Use Resend email on this request.", ...todo].join(" "),
        variant: "destructive",
      });
    } else {
      toast({
        title: `${done}. The lessee got an email.`,
        description: todo.join(" ") || undefined,
        variant: byHand.length ? "destructive" : "default",
      });
    }
    await reload();
  };

  const afterApprove: React.ComponentProps<typeof ApproveRequestDialog>["onApproved"] = async (req, invoice) => {
    const { data: sent, error: mailError } = await sendEmail(req.id);
    const invoiceSent = invoice ? await sendInvoice(invoice.id) : true;
    toast(approvedMessage(!mailError && !!sent?.ok, invoice, invoiceSent));
    await reload();
  };

  const resendEmail = async (row: HoursRequestRow) => {
    const force = !!row.decision_email_sent_at;
    if (force && !window.confirm("The lessee was already emailed about this decision. Send it again?")) return;
    setBusy(row.id);
    const { data: sent, error } = await sendEmail(row.id, force);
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
        <Loader2 className="h-4 w-4 animate-spin" /> Loading hours requests…
      </div>
    );
  }

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const upcoming = requests.filter((r) => r.end_date >= today);
  const past = requests.filter((r) => r.end_date < today);

  return (
    <div className="space-y-4">
      <EditLeaseRequestDialog request={editing} onClose={() => setEditing(null)} onSaved={reload} />
      <ApproveRequestDialog request={approving} onClose={() => setApproving(null)} onApproved={afterApprove} />
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Holiday and special hours ({upcoming.length})</CardTitle>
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
                      {KIND_TEXT[r.kind].en.title} · {requestWhen(r)}
                    </span>
                    <span className="flex items-center gap-1.5">
                      {r.short_notice && (
                        <Badge variant="destructive" className="gap-1">
                          <AlertTriangle className="h-3 w-3" /> Short notice
                        </Badge>
                      )}
                      <LesseeBadges row={r} />
                      <Badge variant={STATUS_VARIANT[r.status]}>{r.withdrawn_at ? "withdrawn" : r.status}</Badge>
                    </span>
                  </div>
                  <div className="text-muted-foreground">
                    {r.contact_name}
                    {r.contact_phone ? ` · ${r.contact_phone}` : ""}
                    {` · sent ${new Date(r.created_at).toLocaleDateString("en-US")}`}
                    {r.edited_at ? ` · edited by OEV ${new Date(r.edited_at).toLocaleDateString("en-US")}` : ""}
                  </div>
                  {r.reason && <div className="whitespace-pre-wrap">{r.reason}</div>}
                  {r.status === "pending" && <div className="text-muted-foreground">{APPROVE_EFFECT[r.kind]}</div>}
                  {r.status === "approved" && r.kind !== "extra" && (
                    <div className="text-muted-foreground">
                      {r.released_blocks.length
                        ? `Freed ${r.released_blocks.length} regular block${r.released_blocks.length === 1 ? "" : "s"} on the website calendar.`
                        : "They had no regular hours left on the calendar for these dates."}
                    </div>
                  )}
                  {(r.status === "approved" || r.status === "cancelled") && r.kind !== "closed" && (
                    <RequestChargeLine tenantId={tenantId} kind="hours" id={r.id} cancelled={r.status === "cancelled"} />
                  )}
                  <LesseeRequestExtras kind={r.kind} id={r.id} row={r} onChanged={reload} />
                  {r.status !== "pending" && !r.withdrawn_at && (
                    <div className="text-muted-foreground">
                      {r.decision_email_sent_at
                        ? `Lessee emailed ${new Date(r.decision_email_sent_at).toLocaleString("en-US")}`
                        : "Lessee not emailed yet"}
                      {r.decision_note ? ` · Note: ${r.decision_note}` : ""}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {r.status === "pending" && (
                      <>
                        <Button size="sm" onClick={() =>
                            setApproving({
                              kind: "hours",
                              id: r.id,
                              title: `${KIND_TEXT[r.kind].en.title}, ${requestWhen(r)}`,
                              billable: r.kind !== "closed",
                            })
                          } disabled={busy === r.id}>
                          {busy === r.id ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Check className="h-4 w-4 mr-1" />}
                          Approve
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
                              table: "hours",
                              id: r.id,
                              kind: r.kind,
                              date: r.start_date,
                              end_date: r.end_date,
                              start: r.start_time,
                              end: r.end_time,
                              notes: r.reason,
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
                    {r.status === "approved" && r.kind === "extra" && onAddCharge && r.start_time && r.end_time && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          onAddCharge({
                            charge_type: "extra_hours",
                            charge_date: r.start_date,
                            description: `${KIND_TEXT[r.kind].en.title} ${r.start_date}, ${timeLabel(r.start_time!)}–${timeLabel(r.end_time!)}`,
                            quantity: hoursBetween(r.start_time!, r.end_time!),
                          })
                        }
                      >
                        <Plus className="h-4 w-4 mr-1" /> Add extra charge
                      </Button>
                    )}
                    {r.status !== "pending" && !r.withdrawn_at && (
                      <Button size="sm" variant="outline" onClick={() => resendEmail(r)} disabled={busy === r.id}>
                        {r.decision_email_sent_at ? "Send email again" : "Resend email"}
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
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Past hours requests ({past.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {past.map((r) => (
                <li key={r.id} className="py-2 flex justify-between gap-2">
                  <span>
                    {KIND_TEXT[r.kind].en.title} · {requestWhen(r)}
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
