import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Loader2 } from "lucide-react";
import { approveRequest, previewCharge, type ChargeKind, type ChargePlan } from "@/lib/leaseBilling";
import { money, num } from "@/lib/leases";

// Approve a lessee request (ClickUp 1dfqjx71hkt). Shows what the contract
// charges before anything happens; Approve saves the calendar, the charge and
// its invoice together, for exactly the total on screen.

export interface RequestToApprove {
  kind: ChargeKind;
  id: string;
  /** "Event: Monthly, Fri Jan 8, 7:00 PM to 11:00 PM" */
  title: string;
  /** false for days off: nothing to bill. */
  billable: boolean;
}

const parse = (v: string): number | null => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));

export default function ApproveRequestDialog({
  request,
  onClose,
  onApproved,
}: {
  request: RequestToApprove | null;
  onClose: () => void;
  /** Runs after the approval is saved: emails, messages and reload. */
  onApproved: (r: RequestToApprove, invoice: { id: string; number: string; total: number } | null, plan: ChargePlan) => Promise<void>;
}) {
  const [hours, setHours] = useState("");
  const [amount, setAmount] = useState("");
  const [noCharge, setNoCharge] = useState(false);
  const [note, setNote] = useState("");
  const [plan, setPlan] = useState<ChargePlan | null>(null);
  const [checking, setChecking] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    setHours("");
    setAmount("");
    setNoCharge(false);
    setNote("");
    setPlan(null);
    setError(null);
    setSaveError(null);
    setSaving(false);
  }, [request]);

  useEffect(() => {
    if (!request) return;
    let stale = false;
    setChecking(true);
    const t = setTimeout(async () => {
      try {
        const p = await previewCharge(request.kind, request.id, { hours: parse(hours), amount: parse(amount), noCharge });
        if (stale) return;
        setPlan(p);
        setError(null);
      } catch (e) {
        if (stale) return;
        setPlan(null);
        setError(e instanceof Error ? e.message : "The charge could not be worked out.");
      }
      if (!stale) setChecking(false);
    }, 300);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [request, hours, amount, noCharge, refresh]);

  if (!request) return null;

  const total = num(plan?.total);
  const willSend = total > 0 && !!plan?.to;
  const ready = !!plan && !checking && !plan.needs_price && !saving;

  const approve = async () => {
    if (!ready || !plan) return;
    setSaving(true);
    setSaveError(null);
    try {
      const r = await approveRequest(
        request.kind, request.id, note.trim() || null,
        { hours: parse(hours), amount: parse(amount), noCharge }, total,
      );
      await onApproved(
        request,
        r.invoice_id ? { id: r.invoice_id, number: r.invoice_number ?? "", total: num(r.total) } : null,
        plan,
      );
      onClose();
    } catch (e) {
      // The amount may have moved (free hours used elsewhere): show the new one.
      setSaveError(e instanceof Error ? e.message : "Could not approve");
      setRefresh((n) => n + 1);
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Approve this request?</DialogTitle>
          <DialogDescription>{request.title}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          {request.billable && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="ar-hours">Extra hours to count</Label>
                  <Input
                    id="ar-hours"
                    type="number"
                    min={0}
                    max={24}
                    step={0.25}
                    disabled={noCharge || saving}
                    placeholder={plan ? String(num(plan.hours_default)) : ""}
                    value={hours}
                    onChange={(e) => setHours(e.target.value)}
                  />
                </div>
                {(plan?.price_missing || amount !== "") && !noCharge && (
                  <div className="space-y-1">
                    <Label htmlFor="ar-amount">Amount to charge ($)</Label>
                    <Input
                      id="ar-amount"
                      type="number"
                      min={1}
                      step={0.01}
                      disabled={saving}
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </div>
                )}
              </div>
              {plan?.needs_price && (
                <p className="text-amber-700">
                  {plan.lease_id
                    ? "Their contract has no price for this. Type the amount, or mark it as no charge."
                    : "They have no signed or sent contract for that date. Type the amount, or mark it as no charge."}
                </p>
              )}
              <div className="flex items-center gap-2">
                <Checkbox id="ar-free" checked={noCharge} disabled={saving} onCheckedChange={(v) => setNoCharge(v === true)} />
                <Label htmlFor="ar-free">No charge this time</Label>
              </div>

              <div className="space-y-2 rounded-md border p-3" aria-live="polite">
                {!plan ? (
                  checking && <Loader2 className="h-4 w-4 animate-spin" aria-label="Working out the charge" />
                ) : (
                  <>
                    {plan.lines.map((l, i) => (
                      <div key={i} className="flex justify-between gap-3">
                        <span>
                          {l.description}
                          {l.charge_type === "extra_hours" &&
                            (l.allowance
                              ? ` (${num(l.quantity)} free hours)`
                              : ` (${num(l.quantity)} h at ${money(l.unit_amount)})`)}
                        </span>
                        <span className="shrink-0">{money(num(l.quantity) * num(l.unit_amount))}</span>
                      </div>
                    ))}
                    <div className="flex justify-between font-semibold">
                      <span>Total</span>
                      <span>{plan.needs_price ? "Needs an amount" : money(total)}</span>
                    </div>
                    {plan.lease_title && plan.lines.length > 0 && !plan.price_missing && (
                      <p className="text-muted-foreground">
                        Prices from {plan.lease_title}.
                      </p>
                    )}
                    {willSend && (
                      <p className="text-muted-foreground break-words">Invoice goes to {[plan.to, ...plan.cc].join(", ")}.</p>
                    )}
                    {total > 0 && !plan.to && (
                      <p className="text-amber-700">
                        No contact is marked "Gets invoices", so no invoice is sent. The charge waits in Extra charges.
                      </p>
                    )}
                  </>
                )}
              </div>
            </>
          )}

          <div className="space-y-1">
            <Label htmlFor="ar-note">Note for the lessee (optional)</Label>
            <Textarea id="ar-note" maxLength={1000} value={note} disabled={saving} onChange={(e) => setNote(e.target.value)} />
          </div>
          {(saveError ?? error) && <p className="text-destructive">{saveError ?? error}</p>}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={saving} onClick={onClose}>Back</Button>
          <Button disabled={!ready} onClick={() => void approve()}>
            {(saving || checking) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {willSend && !plan?.needs_price ? `Approve and send ${money(total)} invoice` : "Approve"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
