// ClickUp 1dfqjx6x0p9: an add-on invoice sent from inside a booking, shown as a
// row of the Invoices tab's "All Invoices" table (was a separate unpaid-only
// card, E-9 / 86e40ach2). Columns match the standalone rows.
import { Link } from "react-router-dom";
import { Ban, Copy, ExternalLink } from "lucide-react";
import { format } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import { addonInvoiceItemLabels, type AddonInvoiceLike } from "@/lib/addonInvoice";
import { addonShownStatus, type AddonListRow } from "@/lib/invoiceList";
import type { InvoiceActionTarget } from "./InvoiceActionDialog";

export interface AddonInvoiceRowData extends AddonListRow, AddonInvoiceLike {
  id: string;
  booking_id: string;
  payment_status: string;
  total_amount: number | null;
  processing_fee: number | null;
  payment_url: string | null;
  void_reason: string | null;
  voided_at: string | null;
  bookings: {
    reservation_number: string | null;
    full_name: string | null;
    email: string | null;
    event_date: string | null;
    status: string | null;
  } | null;
}

const STATUS: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  pending: { label: "Pending", variant: "secondary" },
  paid: { label: "Paid", variant: "default" },
  expired: { label: "Link expired", variant: "destructive" },
  void: { label: "Void", variant: "outline" },
};

export default function AddonInvoiceRow({
  row,
  duplicate,
  onAction,
  onCopyLink,
}: {
  row: AddonInvoiceRowData;
  duplicate: boolean;
  onAction: (target: InvoiceActionTarget) => void;
  onCopyLink: (url: string) => void;
}) {
  const shown = addonShownStatus(row);
  const status = STATUS[shown] ?? { label: shown, variant: "outline" as const };
  const total = Number(row.total_charged ?? row.total_amount ?? 0);
  const items = addonInvoiceItemLabels(row);
  const res = row.bookings?.reservation_number ?? "Booking";
  const fee = Number(row.processing_fee ?? 0);
  const canVoid = !row.paid_at && (row.payment_status === "pending" || row.payment_status === "expired");

  return (
    <TableRow>
      <TableCell data-label="Invoice #" className="font-mono text-xs">
        <Link className="underline" to={`/admin/bookings/${row.booking_id}`}>
          {res}
        </Link>
        <div className="mt-1">
          <Badge variant="outline" className="text-[10px] px-1.5 py-0 w-fit font-sans">
            From booking
          </Badge>
        </div>
      </TableCell>
      <TableCell data-label="Title" className="max-w-[200px]">
        <div className="font-medium">{items.length > 0 ? items.join(" + ") : "Add-on invoice"}</div>
        <div className="text-xs text-muted-foreground">
          Add-on invoice
          {row.bookings?.event_date ? ` · event ${row.bookings.event_date}` : ""}
          {row.bookings?.status === "cancelled" ? " · booking cancelled" : ""}
        </div>
      </TableCell>
      <TableCell data-label="Customer">
        <div className="text-sm">{row.bookings?.email ?? "—"}</div>
        {row.bookings?.full_name && <div className="text-xs text-muted-foreground">{row.bookings.full_name}</div>}
      </TableCell>
      <TableCell data-label="Amount" className="text-right font-medium">
        <div>${total.toFixed(2)}</div>
        {fee > 0 && (
          <div className="text-xs text-muted-foreground">
            ${Number(row.total_amount ?? 0).toFixed(2)} + ${fee.toFixed(2)} fee
          </div>
        )}
      </TableCell>
      <TableCell data-label="Status">
        <Badge variant={status.variant}>{status.label}</Badge>
        {duplicate && (
          <Badge variant="destructive" className="ml-1">
            Duplicate
          </Badge>
        )}
        {row.payment_status === "void" && row.void_reason && (
          <div className="text-[10px] text-muted-foreground max-w-[160px] truncate" title={row.void_reason}>
            {row.void_reason}
          </div>
        )}
      </TableCell>
      <TableCell data-label="Created" className="text-sm text-muted-foreground">
        {format(new Date(row.created_at), "MMM d, yyyy")}
        {row.paid_at && <div className="text-xs text-green-600">Paid {format(new Date(row.paid_at), "MMM d")}</div>}
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-1">
          {shown === "pending" && row.payment_url && (
            <>
              <Button variant="ghost" size="icon" onClick={() => onCopyLink(row.payment_url!)} title="Copy payment link">
                <Copy className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="icon" asChild title="Open payment link">
                <a href={row.payment_url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-4 w-4" />
                </a>
              </Button>
            </>
          )}
          {canVoid && (
            <Button
              variant="ghost"
              size="icon"
              title="Void add-on invoice"
              className="text-destructive hover:text-destructive"
              onClick={() => onAction({ action: "void", kind: "addon", id: row.id, label: `${res} add-on`, amount: total })}
            >
              <Ban className="h-4 w-4" />
            </Button>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}
