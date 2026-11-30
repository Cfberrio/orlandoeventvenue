import { useCallback, useEffect, useState } from "react";
import { format } from "date-fns";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRevenueData } from "@/hooks/useRevenueData";
import { money } from "@/lib/reportMoney";
import { type CancelledReservation, cancelledTotals, refundableAmount } from "@/lib/reportBuckets";
import { orlandoYmd } from "@/lib/orlandoDay";
import RecordRefundDialog from "./RecordRefundDialog";

interface Props {
  startDate: string;
  endDate: string;
  /** Called after a refund is recorded so the summary cards reload. */
  onChanged?: () => void;
}

const ymd = (d: string | null) => (d ? format(new Date(d + "T00:00:00"), "MM/dd/yyyy") : "—");
const tsDay = (ts: string | null) => (ts ? ymd(orlandoYmd(ts)) : "—");

// Luis 2026-11-30: each cancelled booking that collected money, with what was
// collected, what was refunded and what OEV kept. Refunded money is never held.
// None of this is in Net or Gross.
export default function CancelledReservationsView({ startDate, endDate, onChanged }: Props) {
  const { fetchCancelledReservations } = useRevenueData();
  const [rows, setRows] = useState<CancelledReservation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<CancelledReservation | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchCancelledReservations(startDate, endDate);
    if (res.error) setError("Failed to load cancelled reservations");
    setRows(res.data ?? []);
    setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDate, endDate]);

  useEffect(() => {
    load();
  }, [load]);

  const totals = cancelledTotals(rows ?? []);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Cancelled reservations</CardTitle>
        <CardDescription>
          Cancelled bookings where money was collected, listed when a payment or refund on them falls in the range.
          Amounts are for the whole booking. Net kept = collected − refunded. Not part of Net or Gross.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <Skeleton className="h-32 w-full" />
        ) : error ? (
          <p className="text-destructive">{error}</p>
        ) : totals.count === 0 ? (
          <p className="text-muted-foreground text-center">No cancelled reservations with money in this range</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead>Reservation</TableHead>
                  <TableHead>Event date</TableHead>
                  <TableHead className="text-right">Collected</TableHead>
                  <TableHead className="text-right">Refunded</TableHead>
                  <TableHead>Refund date</TableHead>
                  <TableHead className="text-right font-bold">Net kept</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {(rows ?? []).map((r) => (
                  <TableRow key={r.booking_id}>
                    <TableCell className="font-medium">{r.guest_name ?? "—"}</TableCell>
                    <TableCell>{r.reservation_number ?? "—"}</TableCell>
                    <TableCell>{ymd(r.event_date)}</TableCell>
                    <TableCell className="text-right">{money(r.collected)}</TableCell>
                    <TableCell className="text-right">
                      {r.refunded > 0 ? money(r.refunded) : "-"}
                      {r.refund_count > 1 ? <span className="text-xs text-muted-foreground"> ({r.refund_count})</span> : null}
                    </TableCell>
                    <TableCell title={r.refunds.map((x) => `${money(x.amount)} ${x.stripe_refund_id ?? x.method}`).join("\n")}>
                      {r.refund_count > 0 ? tsDay(r.last_refunded_at) : <span className="text-muted-foreground">not recorded</span>}
                    </TableCell>
                    <TableCell className="text-right font-bold">{money(r.net_kept)}</TableCell>
                    <TableCell className="text-right">
                      {refundableAmount(r.collected, r.refunded) > 0 && (
                        <Button size="sm" variant="outline" onClick={() => setSelected(r)}>
                          Record refund
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow className="bg-muted/50 font-bold">
                  <TableCell colSpan={3}>
                    TOTAL · {totals.count} booking{totals.count === 1 ? "" : "s"}
                  </TableCell>
                  <TableCell className="text-right">{money(totals.collected)}</TableCell>
                  <TableCell className="text-right">{money(totals.refunded)}</TableCell>
                  <TableCell />
                  <TableCell className="text-right">{money(totals.held)}</TableCell>
                  <TableCell />
                </TableRow>
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
      <RecordRefundDialog
        reservation={selected}
        onClose={() => setSelected(null)}
        onRecorded={() => {
          load();
          onChanged?.();
        }}
      />
    </Card>
  );
}
