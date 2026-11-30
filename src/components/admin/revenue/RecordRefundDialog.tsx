import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import { useRevenueData } from "@/hooks/useRevenueData";
import { money } from "@/lib/reportMoney";
import { parseMoney, REFUND_METHOD_LABELS } from "@/lib/refundDecision";
import {
  type CancelledReservation,
  REFUND_METHODS,
  type RefundMethod,
  refundableAmount,
  refundTimestamp,
  validateRefundInput,
} from "@/lib/reportBuckets";
import { orlandoToday } from "@/lib/orlandoDay";

interface Props {
  reservation: CancelledReservation | null;
  onClose: () => void;
  onRecorded: () => void;
}

// Records a refund that was already issued (in Stripe, or by cash/Zelle/check).
// It does not move money. The DB (admin_record_refund) refuses refunds above
// what was collected and records the same Stripe refund only once.
export default function RecordRefundDialog({ reservation, onClose, onRecorded }: Props) {
  const { recordRefund } = useRevenueData();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<RefundMethod>("stripe");
  const [stripeRefundId, setStripeRefundId] = useState("");
  const [refundedOn, setRefundedOn] = useState(orlandoToday());
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const left = reservation ? refundableAmount(reservation.collected, reservation.refunded) : 0;

  useEffect(() => {
    if (!reservation) return;
    setAmount(left > 0 ? left.toFixed(2) : "");
    setMethod("stripe");
    setStripeRefundId("");
    setRefundedOn(orlandoToday());
    setNote("");
    setProblem(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservation?.booking_id]);

  if (!reservation) return null;

  const submit = async () => {
    const today = orlandoToday();
    const parsed = parseMoney(amount);
    const err = validateRefundInput({
      amount: parsed,
      collected: reservation.collected,
      refunded: reservation.refunded,
      method,
      stripeRefundId,
      refundedOn,
      today,
    });
    if (err) {
      setProblem(err);
      return;
    }
    setProblem(null);
    setSaving(true);
    const { data, error } = await recordRefund({
      bookingId: reservation.booking_id,
      amount: parsed,
      refundedAt: refundTimestamp(refundedOn, today),
      stripeRefundId: method === "stripe" ? stripeRefundId.trim() : null,
      method,
      note: note.trim() || null,
    });
    setSaving(false);
    if (error || !data) {
      const msg = (error as { message?: string } | null)?.message ?? "Could not record the refund";
      setProblem(msg);
      return;
    }
    if (data.duplicate) {
      toast.info(`That Stripe refund was already recorded. Net kept stays ${money(data.net_kept)}.`);
    } else {
      toast.success(`Refund of ${money(parsed)} recorded. Net kept is now ${money(data.net_kept)}.`);
    }
    onRecorded();
    onClose();
  };

  return (
    <Dialog open={!!reservation} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record refund · {reservation.reservation_number ?? "booking"}</DialogTitle>
          <DialogDescription>
            {reservation.guest_name ?? "Guest"}. Collected {money(reservation.collected)}, refunded so far{" "}
            {money(reservation.refunded)}, left {money(left)}. This records a refund already issued; it does not send
            money.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="refund-amount">Amount refunded</Label>
              <Input
                id="refund-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
              />
            </div>
            <div>
              <Label htmlFor="refund-date">Refund date</Label>
              <Input
                id="refund-date"
                type="date"
                value={refundedOn}
                max={orlandoToday()}
                onChange={(e) => setRefundedOn(e.target.value)}
              />
            </div>
          </div>

          <div>
            <Label>Method</Label>
            <Select value={method} onValueChange={(v) => setMethod(v as RefundMethod)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REFUND_METHODS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {REFUND_METHOD_LABELS[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {method === "stripe" && (
            <div>
              <Label htmlFor="refund-stripe-id">Stripe refund id</Label>
              <Input
                id="refund-stripe-id"
                value={stripeRefundId}
                onChange={(e) => setStripeRefundId(e.target.value)}
                placeholder="re_..."
                autoComplete="off"
              />
            </div>
          )}

          <div>
            <Label htmlFor="refund-note">Note (optional)</Label>
            <Textarea
              id="refund-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={method === "stripe" ? "Reason, who asked" : "Zelle confirmation, check #, reason"}
              rows={2}
            />
          </div>

          {problem && <p className="text-sm text-destructive">{problem}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving || left <= 0}>
            {saving ? "Saving..." : "Record refund"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
