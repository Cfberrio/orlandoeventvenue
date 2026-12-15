import { useEffect, useState } from "react";
import { format } from "date-fns";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { syncToGHL } from "@/hooks/useAdminData";
import {
  type CollectedBreakdown,
  parseMoney,
  REFUND_DECISION_LABELS,
  REFUND_METHOD_LABELS,
  type RefundDecision,
  refundDecisionFor,
  type RefundMethod,
  toCollected,
  validateRefundDecision,
} from "@/lib/refundDecision";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

interface RefundReviewCardProps {
  booking: {
    id: string;
    status: string;
    lifecycle_status: string;
    payment_status: string;
  };
}

interface RefundReview {
  id: string;
  status: "open" | "resolved" | "superseded";
  decision: RefundDecision | null;
  decision_details: {
    refund_amount?: number;
    kept_amount?: number;
    method?: RefundMethod | null;
    reference?: string | null;
    note?: string | null;
    recorded_by_email?: string | null;
  } | null;
  resolved_at: string | null;
  created_at: string;
}

// M-9 (ClickUp 86e40ach2): a cancelled booking that collected money must end
// with a recorded decision (refunded in full, in part, or kept with a reason).
// The refund itself is issued in Stripe (or by cash/Zelle/check); this records it.
export function RefundReviewCard({ booking }: RefundReviewCardProps) {
  const cancelled = booking.status === "cancelled" || booking.lifecycle_status === "cancelled";
  const [open, setOpen] = useState(false);

  const { data: collected } = useQuery({
    queryKey: ["booking-collected", booking.id],
    enabled: cancelled,
    queryFn: async (): Promise<CollectedBreakdown> => {
      const { data, error } = await supabase.rpc("admin_booking_collected" as never, { p_booking_id: booking.id } as never);
      if (error) throw error;
      return toCollected(data);
    },
  });

  const { data: reviews } = useQuery({
    queryKey: ["booking-refund-reviews", booking.id],
    enabled: cancelled,
    queryFn: async (): Promise<RefundReview[]> => {
      const { data, error } = await supabase
        .from("booking_money_reviews" as never)
        .select("id, status, decision, decision_details, resolved_at, created_at")
        .eq("booking_id", booking.id)
        .eq("kind", "refund")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as RefundReview[];
    },
  });

  if (!cancelled || !collected || !reviews) return null;

  const resolved = reviews.filter((r) => r.status === "resolved");
  const hasOpen = reviews.some((r) => r.status === "open");
  const needsDecision = collected.undecided > 0.009 && (booking.payment_status !== "refunded" || hasOpen);

  return (
    <>
      {resolved.map((r) => {
        const d = r.decision_details ?? {};
        return (
          <Card key={r.id} className="border-muted">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Refund decision</CardTitle>
            </CardHeader>
            <CardContent className="text-sm space-y-1">
              <p className="font-medium">{r.decision ? REFUND_DECISION_LABELS[r.decision] ?? r.decision : ""}</p>
              <p>
                Refunded ${Number(d.refund_amount ?? 0).toFixed(2)}
                {d.method ? ` by ${REFUND_METHOD_LABELS[d.method] ?? d.method}` : ""}
                {d.reference ? ` (ref ${d.reference})` : ""} · kept ${Number(d.kept_amount ?? 0).toFixed(2)}
              </p>
              {d.note && <p className="text-muted-foreground">Reason: {d.note}</p>}
              {r.resolved_at && (
                <p className="text-xs text-muted-foreground">
                  Recorded {format(new Date(r.resolved_at), "MM/dd/yyyy h:mm a")}
                  {d.recorded_by_email ? ` by ${d.recorded_by_email}` : ""}
                </p>
              )}
            </CardContent>
          </Card>
        );
      })}
      {needsDecision && (
        <>
          <Card className="border-amber-300 bg-amber-50 dark:bg-amber-950/20">
            <CardHeader className="pb-2">
              <CardTitle className="text-base text-amber-900 dark:text-amber-200">
                {resolved.length > 0
                  ? `$${collected.undecided.toFixed(2)} more was collected after the refund decision`
                  : `Cancelled with $${collected.undecided.toFixed(2)} collected`}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm space-y-3">
              <ul className="text-amber-900 dark:text-amber-200 space-y-0.5">
                {collected.deposit > 0 && <li>Deposit: ${collected.deposit.toFixed(2)}</li>}
                {collected.balance > 0 && <li>Balance: ${collected.balance.toFixed(2)}</li>}
                {collected.addons > 0 && <li>Add-ons: ${collected.addons.toFixed(2)}</li>}
                {collected.decided > 0 && <li>Already decided: -${collected.decided.toFixed(2)}</li>}
              </ul>
              <p className="text-amber-900 dark:text-amber-200">
                Issue any refund in Stripe (or by cash/Zelle/check), then record what was decided here.
              </p>
              <Button size="sm" onClick={() => setOpen(true)}>Record refund decision</Button>
            </CardContent>
          </Card>
          <RefundDecisionDialog open={open} onOpenChange={setOpen} bookingId={booking.id} collected={collected} />
        </>
      )}
    </>
  );
}

function RefundDecisionDialog({
  open,
  onOpenChange,
  bookingId,
  collected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bookingId: string;
  collected: CollectedBreakdown;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [amountText, setAmountText] = useState(collected.undecided.toFixed(2));
  const [method, setMethod] = useState<RefundMethod | "">("stripe");
  const [reference, setReference] = useState("");
  const [refundedOn, setRefundedOn] = useState(format(new Date(), "yyyy-MM-dd"));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setAmountText(collected.undecided.toFixed(2));
      setMethod("stripe");
      setReference("");
      setRefundedOn(format(new Date(), "yyyy-MM-dd"));
      setNote("");
    }
  }, [open, collected.undecided]);

  const amount = parseMoney(amountText);
  const problem = validateRefundDecision({
    amount,
    collected: collected.undecided,
    method,
    reference,
    note,
    refundedOn,
    today: format(new Date(), "yyyy-MM-dd"),
  });
  const decision = Number.isFinite(amount) ? refundDecisionFor(amount, collected.undecided) : null;

  // check feature
  const check = useCheckFeature([
    { name: "amount", ok: Number.isFinite(amount) && amount >= 0 && amount <= collected.undecided + 0.01, label: "refund amount", message: `Please enter an amount from 0 to ${collected.undecided.toFixed(2)}.` },
    { name: "method", ok: !(amount > 0) || !!method, label: "refund method", message: "Please choose how the money was refunded." },
    { name: "reference", ok: !(amount > 0) || method === "cash" || !!reference.trim(), label: "refund reference", message: "Please add the refund reference." },
    { name: "refundedOn", ok: !(amount > 0) || (/^\d{4}-\d{2}-\d{2}$/.test(refundedOn) && refundedOn <= format(new Date(), "yyyy-MM-dd")), label: "refund date", message: "Please choose a refund date that is not in the future." },
    { name: "note", ok: decision === "refunded_in_full" || !!note.trim(), label: "reason", message: "Please say why part of the money is kept." },
  ]);

  const handleSubmit = async () => {
    if (saving) return;
    if (!check.run()) return;
    if (problem) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc("admin_record_refund_decision" as never, {
        p_booking_id: bookingId,
        p_amount: amount,
        p_method: amount > 0 ? method : null,
        p_reference: reference.trim() || null,
        p_refunded_at: amount > 0 ? new Date(`${refundedOn}T12:00:00`).toISOString() : null,
        p_note: note.trim() || null,
      } as never);
      if (error) throw error;
      toast({ title: `Refund decision recorded: ${decision ? REFUND_DECISION_LABELS[decision] : ""}` });
      onOpenChange(false);
      queryClient.invalidateQueries();
      void syncToGHL(bookingId);
    } catch (error) {
      const message = (error as { message?: string })?.message ?? String(error);
      toast({ title: "Refund decision not recorded", description: message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record refund decision</DialogTitle>
          <DialogDescription>
            ${collected.undecided.toFixed(2)} needs a decision. This records what happened to it; it does not move money.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <CheckField check={check} name="amount" className="space-y-2">
            <Label htmlFor="rf-amount">Amount refunded (0 if nothing)</Label>
            <Input id="rf-amount" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
            {decision && <p className="text-xs text-muted-foreground">{REFUND_DECISION_LABELS[decision]}</p>}
          </CheckField>
          {Number.isFinite(amount) && amount > 0 && (
            <>
              <CheckField check={check} name="method" className="space-y-2">
                <Label>Refunded by</Label>
                <Select value={method} onValueChange={(v) => setMethod(v as RefundMethod)}>
                  <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(REFUND_METHOD_LABELS) as RefundMethod[]).map((m) => (
                      <SelectItem key={m} value={m}>{REFUND_METHOD_LABELS[m]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </CheckField>
              <CheckField check={check} name="reference" className="space-y-2">
                <Label htmlFor="rf-ref">Reference {method !== "cash" ? "(required)" : "(optional)"}</Label>
                <Input
                  id="rf-ref"
                  placeholder="Stripe refund id (re_…), Zelle confirmation, check #"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </CheckField>
              <CheckField check={check} name="refundedOn" className="space-y-2">
                <Label htmlFor="rf-date">Refund date</Label>
                <Input id="rf-date" type="date" value={refundedOn} max={format(new Date(), "yyyy-MM-dd")} onChange={(e) => setRefundedOn(e.target.value)} />
              </CheckField>
            </>
          )}
          <CheckField check={check} name="note" className="space-y-2">
            <Label htmlFor="rf-note">
              Reason {decision && decision !== "refunded_in_full" ? "(required: why money is kept)" : "(optional)"}
            </Label>
            <Textarea id="rf-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </CheckField>
          <CheckSummary check={check} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={saving}>{saving ? "Saving..." : "Record decision"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
