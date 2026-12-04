// One remaining balance for a multi-day series (ClickUp 1dfqjx6wgtn).
// Shown on every day of the series instead of the per-day balance link.
// "Send week balance invoice" builds one invoice in the database
// (admin_create_series_balance_invoice) and create-invoice emails it with the
// permanent /pay link. When it is paid, a database trigger marks every day
// fully paid.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { CalendarRange, Mail } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { summarizeSeries, type SeriesDay } from "@/lib/seriesBalance";
import { formatMoney } from "@/lib/paymentSummary";

interface Props {
  bookingId: string;
  seriesId: string;
  customerEmail: string;
}

interface SeriesInvoice {
  id: string;
  invoice_number: string;
  amount: number;
  payment_status: string;
  payment_url: string | null;
  email_sent_at: string | null;
  paid_at: string | null;
  created_at: string;
}

const day = (iso: string, fmt: string) => format(new Date(`${iso}T00:00:00`), fmt);

export function SeriesBalanceCard({ bookingId, seriesId, customerEmail }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);

  const { data, isLoading, error } = useQuery({
    queryKey: ["series-balance", seriesId],
    queryFn: async () => {
      const [daysRes, invRes, alertRes] = await Promise.all([
        supabase
          .from("bookings")
          .select("id, series_id, reservation_number, event_date, start_time, balance_amount, deposit_paid_at, balance_paid_at, status, lifecycle_status")
          .eq("series_id", seriesId),
        supabase
          .from("invoices" as never)
          .select("id, invoice_number, amount, payment_status, payment_url, email_sent_at, paid_at, created_at")
          .eq("series_id", seriesId)
          .neq("payment_status", "void")
          .order("created_at", { ascending: false }),
        // Review WARN 2: the paid trigger refused or failed to mark the days.
        supabase
          .from("booking_events")
          .select("event_type, created_at, metadata")
          .eq("booking_id", bookingId)
          .in("event_type", ["series_balance_mismatch", "series_balance_mark_failed"])
          .order("created_at", { ascending: false })
          .limit(1),
      ]);
      if (daysRes.error) throw daysRes.error;
      if (invRes.error) throw invRes.error;
      return {
        summary: summarizeSeries((daysRes.data ?? []) as SeriesDay[]),
        invoices: (invRes.data ?? []) as unknown as SeriesInvoice[],
        alert: alertRes.error ? null : (alertRes.data?.[0] ?? null),
      };
    },
  });

  const summary = data?.summary;
  const openInvoice = data?.invoices.find((i) => i.payment_status !== "paid") ?? null;
  const paidInvoice = data?.invoices.find((i) => i.payment_status === "paid") ?? null;

  const send = async () => {
    setSending(true);
    try {
      const { data: built, error: rpcError } = await supabase.rpc(
        "admin_create_series_balance_invoice" as never,
        { p_booking_id: bookingId } as never,
      );
      if (rpcError) throw rpcError;
      const inv = built as unknown as {
        invoice_id: string; invoice_number: string; amount: number; already_sent: boolean; needs_resend: boolean;
      };
      if (inv.already_sent || inv.needs_resend) {
        toast({
          title: inv.already_sent
            ? `${inv.invoice_number} was already sent`
            : `${inv.invoice_number} has a link but the email did not go out`,
          description: "Use Resend on the Invoices page.",
          variant: inv.needs_resend ? "destructive" : undefined,
        });
        return;
      }
      const { error: fnError } = await supabase.functions.invoke("create-invoice", {
        body: { invoice_id: inv.invoice_id, customer_email: customerEmail.trim().toLowerCase() },
      });
      if (fnError) {
        throw new Error(
          `${inv.invoice_number} was created but may not have been emailed. Check the Invoices page before trying again.`,
        );
      }
      toast({
        title: `Week balance invoice sent: ${inv.invoice_number}`,
        description: `${formatMoney(Number(inv.amount))} emailed to ${customerEmail}.`,
      });
    } catch (err) {
      toast({
        title: "Could not send the week balance invoice",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    } finally {
      setSending(false);
      setConfirming(false);
      queryClient.invalidateQueries({ queryKey: ["series-balance", seriesId] });
    }
  };

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading week balance…</p>;
  if (error || !summary) {
    return <p className="text-sm text-destructive">Could not load the other days of this series.</p>;
  }

  const range = `${day(summary.firstDay.event_date, "EEE MMM d")} – ${day(summary.lastDay.event_date, "EEE MMM d, yyyy")}`;

  return (
    <div className="rounded-md border border-blue-200 bg-blue-50/50 dark:bg-blue-950/20 p-3 space-y-2" data-testid="series-balance-card">
      <div className="flex items-center gap-2 text-sm font-medium">
        <CalendarRange className="h-4 w-4 text-blue-600" />
        Multi-day booking · {summary.days.length} days
      </div>
      <p className="text-xs text-muted-foreground">{range}</p>
      <div className="flex flex-wrap gap-1">
        {summary.days.map((d) => (
          <Link key={d.id} to={`/admin/bookings/${d.id}`}>
            <Badge variant={d.id === bookingId ? "default" : "outline"} className="text-xs font-mono">
              {day(d.event_date, "EEE")} {d.reservation_number?.replace(/^OEV-/, "")}
            </Badge>
          </Link>
        ))}
      </div>

      {data?.alert && !summary.fullyPaid && (
        <p className="text-xs font-medium text-destructive" data-testid="series-balance-alert">
          The week invoice was paid on {format(new Date(data.alert.created_at), "MMM d, yyyy")} but the days were NOT
          marked paid (balances changed after it was sent). Record the payment on each day by hand.
        </p>
      )}

      {summary.fullyPaid ? (
        <p className="text-sm font-medium text-green-700">
          Week fully paid{paidInvoice ? ` (${paidInvoice.invoice_number})` : ""}.
        </p>
      ) : (
        <>
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">Week remaining balance</span>
            <span className="font-semibold" data-testid="series-open-balance">{formatMoney(summary.openBalance)}</span>
          </div>
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">Due (2 weeks before the first day)</span>
            <span>{day(summary.dueDate, "EEE MMM d, yyyy")}</span>
          </div>
          {summary.unpaidFirstDays > 0 && (
            <p className="text-xs text-amber-700">
              {summary.unpaidFirstDays} day(s) still have the first payment unrecorded.
            </p>
          )}

          {openInvoice?.payment_url ? (
            <p className="text-xs">
              <span className="font-mono">{openInvoice.invoice_number}</span> sent
              {openInvoice.email_sent_at ? ` ${format(new Date(openInvoice.email_sent_at), "MMM d, yyyy")}` : ""} ·{" "}
              {openInvoice.payment_status.replace(/_/g, " ")}.{" "}
              <Link to="/admin/invoices" className="underline">Invoices</Link>
            </p>
          ) : confirming ? (
            <div className="space-y-2">
              <p className="text-xs">
                Email one invoice for {formatMoney(summary.openBalance)} ({summary.openDays} days) to {customerEmail}?
                The link never expires; card or bank transfer.
              </p>
              <div className="flex gap-2">
                <Button size="sm" className="flex-1" onClick={send} disabled={sending}>
                  {sending ? "Sending..." : "Send"}
                </Button>
                <Button size="sm" variant="outline" className="flex-1" onClick={() => setConfirming(false)} disabled={sending}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="w-full text-blue-600 border-blue-300 hover:bg-blue-50"
              onClick={() => setConfirming(true)}
              disabled={summary.openDays === 0 || summary.unpaidFirstDays > 0}
            >
              <Mail className="h-4 w-4 mr-2" />
              {openInvoice ? `Send ${openInvoice.invoice_number}` : "Send week balance invoice"}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
