import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { leaseTable } from "@/hooks/useLeases";
import { confirmRentChange, getRentStatus, monthLabel, rentSentence, setRentAuto, waivableMonths } from "@/lib/leaseBilling";
import { ordinal, type Lease } from "@/lib/leases";
import { X } from "lucide-react";

// Automatic rent on the Contract tab (ClickUp 1dfqjx71hkt): the amount and the
// due day come from this lease, so there is nothing to type on Invoices.

const SELECT = "h-9 rounded-md border bg-background px-2 text-sm";

export default function RentBillingBlock({
  lease,
  today,
  onChanged,
}: {
  lease: Lease;
  today: string;
  onChanged: () => Promise<void>;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const { data: status, error } = useQuery({
    queryKey: ["lease-rent", lease.tenant_id],
    queryFn: () => getRentStatus(lease.tenant_id),
  });

  const run = async (done: string, work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
      toast({ title: done });
    } catch (e) {
      toast({ title: "Not saved", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    }
    await queryClient.invalidateQueries({ queryKey: ["lease-rent", lease.tenant_id] });
    await onChanged();
    setBusy(false);
  };

  const update = (values: Record<string, unknown>) => async () => {
    const { data, error: saveError } = await leaseTable("leases").update(values).eq("id", lease.id).select("id");
    if (saveError) throw new Error(saveError.message);
    if (!data || (data as unknown[]).length === 0) throw new Error("Nothing was saved. Refresh and try again.");
  };

  /** Saves a rent setting; asks first when it would email an invoice right away. */
  const change = (done: string, values: Partial<Lease>) => {
    if (status && !confirmRentChange(lease, status, values, today)) return;
    void run(done, update(values));
  };

  const toggle = (on: boolean) => {
    if (!on && !window.confirm("Stop the automatic rent invoices for this lease? Invoices already sent stay open.")) return;
    void run(on ? "Automatic rent is on" : "Automatic rent is off", () => setRentAuto(lease.id, on));
  };

  if (error) return <p className="text-sm text-destructive">Automatic rent could not load: {(error as Error).message}</p>;
  if (!status) return null;

  const { text, warn } = rentSentence(lease, status);
  const waived = lease.rent_waived_months ?? [];
  const inv = status.invoice;
  const id = `rent-auto-${lease.id}`;

  return (
    <div className="space-y-3 rounded-md border p-3 text-sm">
      <div className="flex items-center gap-3">
        <Switch id={id} checked={!!lease.rent_auto_invoice} disabled={busy} onCheckedChange={toggle} />
        <Label htmlFor={id} className="font-medium">Send the rent invoice automatically</Label>
      </div>
      <p className={warn ? "text-amber-700" : ""}>{text}</p>
      {lease.rent_auto_invoice && inv && (
        <p className="text-muted-foreground break-words">
          Goes to {[inv.to, ...(inv.cc ?? [])].join(", ")}. Schedule:{" "}
          <Link to="/admin/invoices" className="underline underline-offset-2">{inv.number}</Link>.
        </p>
      )}
      {lease.rent_auto_invoice && inv?.last_error && <p className="text-destructive">Last send failed: {inv.last_error}</p>}

      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="space-y-1">
          <Label htmlFor={`${id}-day`}>Send it on</Label>
          <select
            id={`${id}-day`}
            className={`${SELECT} block`}
            disabled={busy}
            value={lease.rent_send_day ?? ""}
            onChange={(e) =>
              change("Send day saved", { rent_send_day: e.target.value ? Number(e.target.value) : null })
            }
          >
            <option value="">The due day</option>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                The {ordinal(d)}
                {lease.rent_due_day && d > lease.rent_due_day ? " of the month before" : ""}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-waive`}>Months with no rent</Label>
          <div className="flex flex-wrap items-center gap-2">
            {[...waived].sort().map((m) => (
              <span key={m} className="inline-flex items-center gap-1 rounded border px-2 py-1">
                {monthLabel(m)}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  disabled={busy}
                  aria-label={`Bill ${monthLabel(m)} again`}
                  onClick={() =>
                    change("Month removed", { rent_waived_months: waived.filter((x) => x !== m) })
                  }
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </span>
            ))}
            <select
              id={`${id}-waive`}
              className={SELECT}
              disabled={busy}
              value=""
              onChange={(e) =>
                e.target.value &&
                change(`${monthLabel(e.target.value)} has no rent`, { rent_waived_months: [...waived, e.target.value].sort() })
              }
            >
              <option value="">Add a month</option>
              {waivableMonths(lease, today).map((m) => (
                <option key={m} value={m}>{monthLabel(m)}</option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </div>
  );
}
