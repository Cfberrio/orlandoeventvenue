import { useEffect, useState } from "react";
import { format } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { syncToGHL } from "@/hooks/useAdminData";
import {
  PAYMENT_METHOD_LABELS,
  type PaymentKind,
  type PaymentMethod,
  recordablePaymentKinds,
  expectedPaymentAmount,
  validateRecordPayment,
} from "@/lib/recordPayment";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

interface RecordPaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  booking: {
    id: string;
    deposit_amount: number | string | null;
    balance_amount: number | string | null;
    deposit_paid_at: string | null;
    balance_paid_at: string | null;
  };
  onRecorded: () => void;
}

const BALANCE_JOB_TYPES = ["create_balance_payment_link", "balance_retry_1", "balance_retry_2", "balance_retry_3"];

async function balanceFollowUpExists(bookingId: string): Promise<boolean> {
  const [{ count, error: jobsError }, { data: b, error: bookingError }] = await Promise.all([
    supabase
      .from("scheduled_jobs")
      .select("id", { count: "exact", head: true })
      .eq("booking_id", bookingId)
      .in("job_type", BALANCE_JOB_TYPES)
      .eq("status", "pending"),
    supabase.from("bookings").select("balance_payment_url").eq("id", bookingId).maybeSingle(),
  ]);
  if (jobsError || bookingError) return false;
  return (count ?? 0) > 0 || Boolean(b?.balance_payment_url);
}

const KIND_LABELS: Record<PaymentKind, string> = {
  deposit: "Deposit",
  balance: "Balance",
  full: "Full amount (deposit + balance)",
};

// M-7 / M-8 (ClickUp 86e40ach2): record a payment made outside Stripe.
// The server (admin_record_payment) re-checks every rule; this form only
// prefills the exact amount owed and catches obvious mistakes early.
export function RecordPaymentDialog({ open, onOpenChange, booking, onRecorded }: RecordPaymentDialogProps) {
  const { toast } = useToast();
  const kinds = recordablePaymentKinds(booking);
  const [kind, setKind] = useState<PaymentKind | "">(kinds[0] ?? "");
  const [method, setMethod] = useState<PaymentMethod | "">("");
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(format(new Date(), "yyyy-MM-dd"));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  // Server refused because a Stripe link for this step may still be live.
  const [openLinkWarning, setOpenLinkWarning] = useState<string | null>(null);
  const [confirmOpenLink, setConfirmOpenLink] = useState(false);
  const amount = kind ? expectedPaymentAmount(booking, kind) : 0;
  const problem = validateRecordPayment({ kind, method, reference, paidOn, today: format(new Date(), "yyyy-MM-dd") });

  // check feature
  const check = useCheckFeature([
    { name: "kind", ok: !!kind, label: "payment type", message: "Please choose what was paid." },
    { name: "method", ok: !!method, label: "payment method", message: "Please choose the payment method." },
    { name: "reference", ok: !method || method === "cash" || !!reference.trim(), label: "payment reference", message: "Please add a reference for this payment method." },
    { name: "paidOn", ok: /^\d{4}-\d{2}-\d{2}$/.test(paidOn) && paidOn <= format(new Date(), "yyyy-MM-dd"), label: "date received", message: "Please choose a date that is not in the future." },
    { name: "confirmOpenLink", ok: !openLinkWarning || confirmOpenLink, label: "open link confirmation", message: "Please confirm that the guest was told not to use the open link." },
  ]);

  useEffect(() => {
    if (open) {
      check.reset();
      setKind(recordablePaymentKinds(booking)[0] ?? "");
      setMethod("");
      setReference("");
      setPaidOn(format(new Date(), "yyyy-MM-dd"));
      setNote("");
      setOpenLinkWarning(null);
      setConfirmOpenLink(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, booking.id, booking.deposit_paid_at, booking.balance_paid_at]);

  const handleSubmit = async () => {
    if (saving) return;
    if (!check.run()) return;
    if (problem || !kind || !method) return;
    if (openLinkWarning && !confirmOpenLink) return;
    setSaving(true);
    try {
      // Noon local time on the chosen day keeps the date stable across time zones.
      const paidAt = new Date(`${paidOn}T12:00:00`).toISOString();
      const { error } = await supabase.rpc("admin_record_payment" as never, {
        p_booking_id: booking.id,
        p_kind: kind,
        p_amount: amount,
        p_method: method,
        p_reference: reference.trim() || null,
        p_paid_at: paidAt,
        p_note: note.trim() || null,
        p_confirm_open_link: confirmOpenLink,
      } as never);
      if (error) {
        const msg = (error as { message?: string }).message ?? "";
        if (msg.includes("OPEN_STRIPE_LINK")) {
          setOpenLinkWarning(msg.replace(/^.*OPEN_STRIPE_LINK:\s*/, ""));
          return;
        }
        throw error;
      }
      toast({ title: `${KIND_LABELS[kind]} of $${amount.toFixed(2)} recorded (${PAYMENT_METHOD_LABELS[method]})` });
      onOpenChange(false);
      onRecorded();
      // Keep the CRM in step with the new payment status (fire and forget;
      // a GHL failure must not undo a recorded payment).
      void syncToGHL(booking.id);
      if (kind === "deposit") {
        // Same follow-up the Stripe deposit webhook runs: schedule the balance
        // link and reminders (idempotent: skips if balance jobs exist).
        const { data: sched, error: schedError } = await supabase.functions.invoke("schedule-balance-payment", {
          body: { booking_id: booking.id },
        });
        // The scheduler can answer 200 even when a job insert failed, so check
        // what was actually persisted: pending balance jobs or a balance link.
        const scheduled = !schedError && !(sched as { error?: string } | null)?.error
          ? await balanceFollowUpExists(booking.id)
          : false;
        if (!scheduled) {
          toast({
            title: "Deposit recorded, but the balance link could not be scheduled",
            description: "Send it with \"Send Balance Payment Link\" on this page when it is due.",
            variant: "destructive",
          });
        }
      }
    } catch (error) {
      const message = (error as { message?: string })?.message ?? String(error);
      toast({ title: "Payment not recorded", description: message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>
            For money received outside Stripe (cash, Zelle, check, another card terminal). Stripe payments are
            recorded automatically; do not use this for them.
          </DialogDescription>
        </DialogHeader>

        {kinds.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4">Nothing left to record: this booking is fully paid.</p>
        ) : (
          <div className="space-y-4 py-2">
            <CheckField check={check} name="kind" className="space-y-2">
              <Label>What was paid</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as PaymentKind)}>
                <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>
                  {kinds.map((k) => (
                    <SelectItem key={k} value={k}>{KIND_LABELS[k]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CheckField>

            <div className="flex items-center justify-between rounded border p-3">
              <span className="text-sm text-muted-foreground">Amount (must match what is owed)</span>
              <span className="font-semibold">${amount.toFixed(2)}</span>
            </div>

            <CheckField check={check} name="method" className="space-y-2">
              <Label>Method</Label>
              <Select value={method} onValueChange={(v) => setMethod(v as PaymentMethod)}>
                <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                    <SelectItem key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CheckField>

            <CheckField check={check} name="reference" className="space-y-2">
              <Label htmlFor="rp-ref">Reference {method && method !== "cash" ? "(required)" : "(optional)"}</Label>
              <Input
                id="rp-ref"
                placeholder="Zelle confirmation, check #, receipt #"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </CheckField>

            <CheckField check={check} name="paidOn" className="space-y-2">
              <Label htmlFor="rp-date">Date received</Label>
              <Input id="rp-date" type="date" value={paidOn} max={format(new Date(), "yyyy-MM-dd")} onChange={(e) => setPaidOn(e.target.value)} />
            </CheckField>

            <div className="space-y-2">
              <Label htmlFor="rp-note">Note (optional)</Label>
              <Textarea id="rp-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>

            <div className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
              {kind === "deposit" && (
                <p>
                  The balance link and reminders are scheduled the same way as after a card deposit. If that fails
                  you will see an alert; then use "Send Balance Payment Link" when it is due.
                </p>
              )}
              <p>
                If the guest already received a Stripe payment link for this step, it may still be payable. If they
                pay it too, you will get a "possible double payment" alert; refund the second charge in Stripe.
              </p>
            </div>

            {openLinkWarning && (
              <CheckField check={check} name="confirmOpenLink" className="rounded border border-destructive/40 bg-destructive/5 p-3 text-xs space-y-2">
                <p className="font-medium text-destructive">Stripe link still open</p>
                <p>{openLinkWarning}.</p>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={confirmOpenLink}
                    onChange={(e) => setConfirmOpenLink(e.target.checked)}
                  />
                  <span>I told the guest not to use that link. Record anyway (this is saved in the history).</span>
                </label>
              </CheckField>
            )}
            <CheckSummary check={check} />
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          {kinds.length > 0 && (
            <Button onClick={handleSubmit} disabled={saving}>
              {saving ? "Recording..." : "Record payment"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
