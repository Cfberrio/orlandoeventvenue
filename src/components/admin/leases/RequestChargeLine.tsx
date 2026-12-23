import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useLeaseTenant } from "@/hooks/useLeases";
import { requestColumn, sendInvoice, voidRequestInvoices, type ChargeKind } from "@/lib/leaseBilling";
import { money, num } from "@/lib/leases";
import { Loader2 } from "lucide-react";

/**
 * The charge an approved request produced, and a way to send its invoice if the
 * email failed. On a cancelled request: only an invoice that is still there.
 */
export default function RequestChargeLine({
  tenantId,
  kind,
  id,
  cancelled = false,
}: {
  tenantId: string;
  kind: ChargeKind;
  id: string;
  cancelled?: boolean;
}) {
  const { data } = useLeaseTenant(tenantId);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [sending, setSending] = useState(false);
  if (!data) return null;

  const charges = data.charges.filter((c) => c[requestColumn(kind)] === id);
  const billed = charges.filter((c) => !c.allowance);
  const free = charges.filter((c) => c.allowance).reduce((n, c) => n + num(c.quantity), 0);
  const total = billed.reduce((n, c) => n + num(c.amount), 0);
  const invoice = data.invoices.find((i) => billed.some((c) => c.invoice_id === i.id));
  const paid = invoice?.payment_status === "paid";

  const send = async () => {
    if (!invoice) return;
    setSending(true);
    const ok = await sendInvoice(invoice.id);
    setSending(false);
    toast(ok ? { title: `${invoice.invoice_number} sent` } : { title: "The invoice email did not go out", variant: "destructive" });
    await queryClient.invalidateQueries({ queryKey: ["lease-tenant", tenantId] });
  };

  if (cancelled) {
    if (!invoice || invoice.payment_status === "void") return null;
    const voidIt = async () => {
      setSending(true);
      const problems = await voidRequestInvoices(kind, id);
      setSending(false);
      toast(problems.length
        ? { title: "Not voided", description: problems.join(" "), variant: "destructive" }
        : { title: `${invoice.invoice_number} voided` });
      await queryClient.invalidateQueries({ queryKey: ["lease-tenant", tenantId] });
    };
    return (
      <div className="flex flex-wrap items-center gap-2 text-amber-700">
        <span>
          {paid
            ? `${invoice.invoice_number} for this was already paid: refund it or keep it as credit.`
            : `${invoice.invoice_number} (${money(total)}) is still open and can be paid.`}
        </span>
        {!paid && (
          <Button size="sm" variant="outline" disabled={sending} onClick={() => void voidIt()}>
            {sending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            Void invoice
          </Button>
        )}
      </div>
    );
  }

  const parts = [
    free > 0 ? `${free} free hours used` : null,
    invoice
      ? `${money(total)} on ${invoice.invoice_number}, ${paid ? "paid" : invoice.email_sent_at ? "sent" : "not sent yet"}`
      : total > 0
        ? `${money(total)} waiting in Extra charges`
        : null,
  ].filter(Boolean);

  return (
    <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
      <span>{parts.length ? `Charge: ${parts.join("; ")}.` : "No charge."}</span>
      {invoice && !paid && !invoice.email_sent_at && (
        <Button size="sm" variant="outline" disabled={sending} onClick={() => void send()}>
          {sending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
          Send invoice
        </Button>
      )}
    </div>
  );
}
