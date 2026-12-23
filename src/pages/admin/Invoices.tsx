import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  FileText,
  Plus,
  ExternalLink,
  Copy,
  CopyPlus,
  Ban,
  BadgeCheck,
  Send,
  RefreshCw,
  Square,
  Zap,
  CalendarClock,
} from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import CreateInvoiceDialog, { type InvoiceInitialData } from "@/components/admin/CreateInvoiceDialog";
import EditRecurringDayDialog from "@/components/admin/EditRecurringDayDialog";
import { formatSendDate, monthlyScheduleLabel } from "@/lib/recurringSchedule";
import InvoiceActionDialog, { type InvoiceActionTarget } from "@/components/admin/InvoiceActionDialog";
import AddonInvoiceRow from "@/components/admin/AddonInvoiceRow";
import { useAllAddonInvoices } from "@/hooks/useAllAddonInvoices";
import { duplicateAddonIds } from "@/lib/addonInvoices";
import { invoiceTotals, mergeInvoices, type InvoiceSource } from "@/lib/invoiceList";
import { achSyncMessage, manageInvoice } from "@/lib/manageInvoice";
import {
  PAYMENT_METHOD_LABEL,
  isAchOn,
  modeForAchToggle,
  normalizeMode,
  type PaymentMethodMode,
} from "@/lib/invoicePaymentMethod";

interface Invoice {
  id: string;
  invoice_number: string;
  title: string;
  description: string | null;
  amount: number;
  subtotal: number | null;
  discount_type: "percent" | "fixed" | null;
  discount_value: number | null;
  discount_amount: number | null;
  processing_fee: number | null;
  total_charged: number | null;
  customer_email: string;
  customer_name: string | null;
  payment_status: string;
  payment_url: string | null;
  paid_at: string | null;
  created_at: string;
  line_items: { label: string; amount: number }[] | null;
  is_recurring: boolean;
  recurring_active: boolean;
  recurring_interval_days: number | null;
  recurring_next_send_at: string | null;
  recurring_parent_id: string | null;
  recurring_day_of_month: number | null;
  recurring_last_sent_at: string | null;
  recurring_template_only: boolean;
  recurring_last_error?: string | null;
  recurring_last_error_at?: string | null;
  void_reason?: string | null;
  paid_offline_method?: string | null;
  paid_offline_reference?: string | null;
  // Card or ACH (ClickUp 1dfqjx6y59h).
  payment_method_mode?: PaymentMethodMode | null;
  cc_emails?: string[] | null;
  lease_tenant_id?: string | null;
  paid_via?: string | null;
  email_sent_at?: string | null;
  ach_processing_at?: string | null;
  ach_failed_at?: string | null;
  ach_failure_reason?: string | null;
  receipt_error?: string | null;
}

const statusConfig: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  pending: { label: "Pending", variant: "secondary" },
  // ACH debit started; paid only when Stripe confirms (up to 4 business days).
  processing: { label: "ACH processing", variant: "secondary" },
  paid: { label: "Paid", variant: "default" },
  expired: { label: "Expired", variant: "destructive" },
  cancelled: { label: "Cancelled", variant: "outline" },
  void: { label: "Void", variant: "outline" },
};

function frequencyLabel(inv: Pick<Invoice, "recurring_day_of_month" | "recurring_interval_days">): string {
  if (inv.recurring_day_of_month) return monthlyScheduleLabel(inv.recurring_day_of_month);
  const days = inv.recurring_interval_days;
  if (!days) return "";
  if (days === 7) return "Weekly";
  if (days === 14) return "Bi-weekly";
  // Legacy "Monthly" rows: +30 days, so the date drifts until a day is picked.
  if (days === 30) return "Every 30 days";
  return `Every ${days}d`;
}

// Monthly rows (and legacy 30-day ones, which are converted on save) can pick a
// calendar day. Weekly / bi-weekly / custom stay interval-based.
function canChangeSendDay(inv: Invoice): boolean {
  return (
    inv.is_recurring &&
    !inv.recurring_parent_id &&
    inv.recurring_active &&
    (inv.recurring_day_of_month != null || inv.recurring_interval_days === 30)
  );
}

// A recurring parent created with "Wait until the chosen day" was never sent:
// it is the template the cron clones on that day, not an open invoice.
function isScheduledTemplate(inv: Invoice): boolean {
  return inv.recurring_template_only && inv.payment_status === "pending" && !inv.payment_url;
}

export default function Invoices() {
  const { toast } = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [duplicateData, setDuplicateData] = useState<InvoiceInitialData | null>(null);
  const [scheduleTarget, setScheduleTarget] = useState<Invoice | null>(null);
  const [actionTarget, setActionTarget] = useState<InvoiceActionTarget | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [source, setSource] = useState<InvoiceSource>("all");

  const { data: invoices, isLoading, refetch } = useQuery({
    queryKey: ["admin-invoices"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("invoices" as any)
        .select("*")
        .order("created_at", { ascending: false });

      if (error) throw error;
      return data as unknown as Invoice[];
    },
  });

  // Automatic rent (1dfqjx71hkt): the lease owns these schedules, so the send
  // day and the stop button live on the Contract tab, not here.
  const { data: rentTenants } = useQuery({
    queryKey: ["rent-schedules"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("lease_tenants")
        .select("id, rent_invoice_id")
        .not("rent_invoice_id", "is", null);
      if (error) throw error;
      return new Map((data as { id: string; rent_invoice_id: string }[]).map((t) => [t.rent_invoice_id, t.id]));
    },
  });

  // Add-on invoices sent from inside each booking (ClickUp 1dfqjx6x0p9).
  const {
    data: addonInvoices,
    isLoading: addonsLoading,
    error: addonsError,
    refetch: refetchAddons,
  } = useAllAddonInvoices();
  const refetchAll = () => {
    void refetch();
    void refetchAddons();
  };
  // Duplicates only matter while unpaid: the office voids the older copies.
  const addonDupes = useMemo(
    () => duplicateAddonIds((addonInvoices ?? []).filter((r) => r.payment_status === "pending" || r.payment_status === "expired")),
    [addonInvoices],
  );

  // ACH stuck in processing: ask Stripe what really happened.
  const checkAchWithStripe = async (inv: Invoice) => {
    setSyncingId(inv.id);
    try {
      const result = await manageInvoice(supabase, { action: "sync_ach", kind: "invoice", id: inv.id });
      const msg = achSyncMessage(result);
      toast({ ...msg, variant: result.ok ? "default" : "destructive" });
      if (result.ok) await refetch();
    } finally {
      setSyncingId(null);
    }
  };

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: "Payment link copied to clipboard" });
    } catch {
      toast({
        title: "Payment link ready",
        description: url,
      });
    }
  };

  // E-8 (86e40ach2): invoices are voided, not deleted. Delete left the Stripe
  // link payable, and a payment on a deleted invoice failed every webhook retry.
  const openAction = (inv: Invoice, action: InvoiceActionTarget["action"]) =>
    setActionTarget({
      action,
      kind: "invoice",
      id: inv.id,
      label: inv.invoice_number,
      amount: Number(inv.total_charged ?? inv.amount),
      recurringParent: inv.is_recurring && !inv.recurring_parent_id,
    });

  const stopRecurring = async (id: string, invoiceNumber: string) => {
    if (!confirm(`Stop recurring for invoice ${invoiceNumber}? No more automatic invoices will be sent.`)) {
      return;
    }

    const { error } = await (supabase as any)
      .from("invoices")
      .update({ recurring_active: false })
      .eq("id", id);

    if (error) {
      toast({ title: "Failed to stop recurring", description: error.message, variant: "destructive" });
    } else {
      toast({ title: `Recurring stopped for ${invoiceNumber}` });
      refetch();
    }
  };

  // "ACH on" (payer's choice) or card only, changeable while nothing has been paid. The
  // /pay page reads it on every visit, and a recurring parent passes it on to
  // the next months' invoices.
  const changePaymentMode = async (inv: Invoice, mode: PaymentMethodMode) => {
    if (normalizeMode(inv.payment_method_mode) === mode) return;
    const { data, error } = await (supabase as any)
      .from("invoices")
      .update({ payment_method_mode: mode })
      .eq("id", inv.id)
      .is("paid_at", null)
      .in("payment_status", ["pending", "expired"])
      .select("id");
    if (error) {
      toast({ title: "Could not change the payment method", description: error.message, variant: "destructive" });
    } else if (!data?.length) {
      toast({ title: "Not changed", description: "The invoice was paid, voided or an ACH payment started. Reload the page.", variant: "destructive" });
    } else {
      toast({
        title: `${inv.invoice_number}: ${mode === "card" ? "ACH off (card only)" : "ACH on (payer chooses card or ACH)"}`,
        description: inv.email_sent_at
          ? "The pay link already follows it. The amount in the email already sent is not updated; use Resend if the customer needs the new total."
          : undefined,
      });
    }
    refetch();
  };

  const duplicateInvoice = (inv: Invoice) => {
    setDuplicateData({
      title: inv.title,
      description: inv.description,
      lineItems: inv.line_items ?? [],
      customerEmail: inv.customer_email,
      customerName: inv.customer_name,
      discountType: inv.discount_type,
      discountValue: inv.discount_value != null ? Number(inv.discount_value) : null,
      paymentMethodMode: normalizeMode(inv.payment_method_mode),
      ccEmails: inv.cc_emails ?? [],
      leaseTenantId: inv.lease_tenant_id ?? null,
    });
    setDialogOpen(true);
  };

  const parentsById = new Map((invoices ?? []).map((i) => [i.id, i]));
  // Standalone + add-on invoices from bookings. An ACH payment in flight is
  // still owed money: counted as pending until it clears. Revenue uses
  // total_charged (subtotal + fee), falling back to amount for legacy rows.
  const totals = invoiceTotals(
    invoices,
    addonInvoices,
    (i) => (i.payment_status === "pending" || i.payment_status === "processing") && !isScheduledTemplate(i),
  );
  const totalPending = totals.pending;
  const totalPaid = totals.paid;
  const totalRevenue = totals.revenue;
  const rows = mergeInvoices(invoices, addonInvoices, source);
  const sourceCounts = {
    all: (invoices?.length ?? 0) + (addonInvoices?.length ?? 0),
    standalone: invoices?.length ?? 0,
    booking: addonInvoices?.length ?? 0,
  };
  const activeRecurring = invoices?.filter((i) => i.recurring_active).length ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Invoices</h1>
          <p className="text-muted-foreground">
            Standalone invoices and the add-on invoices sent from each booking
          </p>
        </div>
        <Button className="shrink-0" onClick={() => setDialogOpen(true)}>
          <Plus className="h-4 w-4 mr-2" />
          Create New Invoice
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Pending</CardTitle>
            <FileText className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totalPending}</div>
            {totals.pendingFromBookings > 0 && (
              <p className="text-xs text-muted-foreground">{totals.pendingFromBookings} from bookings</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Paid</CardTitle>
            <FileText className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600">{totalPaid}</div>
            {totals.paidFromBookings > 0 && (
              <p className="text-xs text-muted-foreground">{totals.paidFromBookings} from bookings</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Revenue</CardTitle>
            <FileText className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600">
              ${totalRevenue.toLocaleString("en-US", { minimumFractionDigits: 2 })}
            </div>
            {totals.revenueFromBookings > 0 && (
              <p className="text-xs text-muted-foreground">
                incl. ${totals.revenueFromBookings.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} from bookings
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Active Recurring</CardTitle>
            <RefreshCw className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-amber-600">{activeRecurring}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle>All Invoices</CardTitle>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Invoice source">
            {(
              [
                ["all", "All"],
                ["standalone", "Standalone"],
                ["booking", "From bookings"],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                variant={source === key ? "default" : "outline"}
                aria-pressed={source === key}
                onClick={() => setSource(key)}
              >
                {label} ({sourceCounts[key]})
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {addonsError && (
            <p className="text-destructive text-sm mb-3">
              Could not load the invoices sent from bookings: {(addonsError as Error).message}
            </p>
          )}
          {isLoading || addonsLoading ? (
            <p className="text-muted-foreground text-center py-8">Loading...</p>
          ) : rows.length === 0 ? (
            <p className="text-muted-foreground text-center py-8">
              {source === "booking"
                ? "No invoices sent from bookings yet."
                : 'No invoices yet. Click "Create New Invoice" to get started.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table className="table-stack">
                <TableHeader>
                  <TableRow>
                    <TableHead>Invoice #</TableHead>
                    <TableHead>Title</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((item) => {
                    if (item.source === "booking") {
                      return (
                        <AddonInvoiceRow
                          key={`addon-${item.id}`}
                          row={item.addon}
                          duplicate={addonDupes.has(item.id)}
                          onAction={setActionTarget}
                          onCopyLink={copyLink}
                        />
                      );
                    }
                    const inv = item.invoice;
                    const status = isScheduledTemplate(inv)
                      ? { label: inv.recurring_active ? "Scheduled" : "Not sent", variant: "outline" as const }
                      : statusConfig[inv.payment_status] ?? statusConfig.pending;
                    const isParentRecurring = inv.is_recurring && !inv.recurring_parent_id;
                    const isChild = !!inv.recurring_parent_id;
                    const parent = isChild ? parentsById.get(inv.recurring_parent_id!) : undefined;
                    // Children act on their parent's schedule.
                    const scheduleOwner = isChild ? parent : inv;
                    const hasDiscount =
                      inv.discount_amount != null &&
                      Number(inv.discount_amount) > 0 &&
                      inv.subtotal != null;
                    return (
                      <TableRow key={inv.id}>
                        <TableCell data-label="Invoice #" className="font-mono text-xs">
                          {inv.invoice_number}
                        </TableCell>
                        <TableCell data-label="Title" className="max-w-[200px]">
                          <div className="font-medium truncate">{inv.title}</div>
                          {inv.line_items && inv.line_items.length > 0 && (
                            <div className="text-xs text-muted-foreground">
                              {inv.line_items.length} item{inv.line_items.length !== 1 ? "s" : ""}
                            </div>
                          )}
                          {isParentRecurring && (
                            <div className="mt-1 flex flex-col gap-0.5">
                              <Badge
                                variant={inv.recurring_active ? "default" : "outline"}
                                className="text-[10px] px-1.5 py-0 w-fit"
                              >
                                <RefreshCw className="h-3 w-3 mr-1" />
                                {inv.recurring_active ? "Recurring" : "Stopped"}{" "}
                                {frequencyLabel(inv)}
                              </Badge>
                              {inv.recurring_active && inv.recurring_next_send_at && (
                                <span className="text-[10px] text-muted-foreground">
                                  Next: {formatSendDate(new Date(inv.recurring_next_send_at))} 3 PM ET
                                </span>
                              )}
                              {rentTenants?.has(inv.id) && (
                                <Link
                                  to={`/admin/leases/${rentTenants.get(inv.id)}?tab=contract`}
                                  className="text-[10px] underline underline-offset-2"
                                >
                                  Automatic rent: change it on the lease
                                </Link>
                              )}
                              {/* M-31 / E-13 (86e40ach2): a failed send is visible and retried daily. */}
                              {inv.recurring_last_error && (
                                <span className="text-[10px] text-destructive" title={inv.recurring_last_error}>
                                  Last send failed
                                  {inv.recurring_last_error_at ? ` ${formatSendDate(new Date(inv.recurring_last_error_at))}` : ""}
                                  : retried at the next run. {inv.recurring_last_error.slice(0, 80)}
                                </span>
                              )}
                            </div>
                          )}
                          {isChild && (
                            <div className="mt-1 flex flex-col gap-0.5">
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0 w-fit">
                                <Zap className="h-3 w-3 mr-1" />
                                Auto-sent
                              </Badge>
                              {parent && (
                                <span className="text-[10px] text-muted-foreground">
                                  {parent.recurring_active ? frequencyLabel(parent) : "Recurring stopped"}
                                </span>
                              )}
                            </div>
                          )}
                        </TableCell>
                        <TableCell data-label="Customer">
                          <div className="text-sm">{inv.customer_email}</div>
                          {inv.customer_name && (
                            <div className="text-xs text-muted-foreground">
                              {inv.customer_name}
                            </div>
                          )}
                        </TableCell>
                        <TableCell data-label="Amount" className="text-right font-medium">
                          <div>${Number(inv.total_charged ?? inv.amount).toFixed(2)}</div>
                          {hasDiscount && (
                            <div className="text-xs text-green-600">
                              <span className="line-through text-muted-foreground">
                                ${Number(inv.subtotal).toFixed(2)}
                              </span>{" "}
                              −${Number(inv.discount_amount).toFixed(2)}
                              {inv.discount_type === "percent" && inv.discount_value != null
                                ? ` (${Number(inv.discount_value)}%)`
                                : ""}
                            </div>
                          )}
                          {inv.processing_fee != null && inv.processing_fee > 0 && (
                            <div className="text-xs text-muted-foreground">
                              ${Number(inv.amount).toFixed(2)} + ${Number(inv.processing_fee).toFixed(2)} fee
                            </div>
                          )}
                        </TableCell>
                        <TableCell data-label="Status">
                          <Badge variant={status.variant}>{status.label}</Badge>
                          {inv.payment_status === "void" && inv.void_reason && (
                            <div className="text-[10px] text-muted-foreground max-w-[160px] truncate" title={inv.void_reason}>
                              {inv.void_reason}
                            </div>
                          )}
                          {inv.paid_via === "us_bank_account" && (
                            <div className="text-[10px] text-muted-foreground">Paid by bank transfer (ACH)</div>
                          )}
                          {inv.payment_status === "processing" && (
                            <div className="text-[10px] text-muted-foreground max-w-[170px]">
                              Bank transfer started
                              {inv.ach_processing_at ? ` ${format(new Date(inv.ach_processing_at), "MMM d")}` : ""}. Not paid until
                              Stripe confirms (up to 4 business days).
                              <Button
                                variant="link"
                                size="sm"
                                className="h-auto p-0 text-[10px]"
                                disabled={syncingId === inv.id}
                                onClick={() => void checkAchWithStripe(inv)}
                              >
                                {syncingId === inv.id ? "Checking…" : "Check with Stripe"}
                              </Button>
                            </div>
                          )}
                          {inv.paid_at && inv.receipt_error && (
                            <div className="text-[10px] text-destructive max-w-[170px]" title={inv.receipt_error}>
                              Receipt not sent: email the customer a receipt
                              <span className="block text-muted-foreground">{inv.receipt_error}</span>
                            </div>
                          )}
                          {inv.ach_failed_at && !inv.paid_at && inv.payment_status !== "processing" && (
                            <div
                              className="text-[10px] text-destructive max-w-[170px]"
                              title={inv.ach_failure_reason ?? ""}
                            >
                              ACH failed {format(new Date(inv.ach_failed_at), "MMM d")}
                              {inv.ach_failure_reason ? `: ${inv.ach_failure_reason.slice(0, 60)}` : ""}
                            </div>
                          )}
                          {!inv.paid_at && (inv.payment_status === "pending" || inv.payment_status === "expired") ? (
                            <label className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                              <Switch
                                aria-label={`ACH for ${inv.invoice_number}`}
                                className="scale-75 origin-left"
                                checked={isAchOn(inv.payment_method_mode)}
                                onCheckedChange={(on) => void changePaymentMode(inv, modeForAchToggle(on))}
                              />
                              ACH {isAchOn(inv.payment_method_mode) ? "on" : "off"}
                            </label>
                          ) : (
                            isAchOn(inv.payment_method_mode) &&
                            !inv.paid_via && (
                              <div className="text-[10px] text-muted-foreground">
                                {PAYMENT_METHOD_LABEL[normalizeMode(inv.payment_method_mode)]}
                              </div>
                            )
                          )}
                          {inv.paid_offline_method && (
                            <div className="text-[10px] text-muted-foreground" title={inv.paid_offline_reference ?? ""}>
                              Paid offline ({inv.paid_offline_method.replace(/_/g, " ")})
                            </div>
                          )}
                        </TableCell>
                        <TableCell data-label="Created" className="text-sm text-muted-foreground">
                          {format(new Date(inv.created_at), "MMM d, yyyy")}
                          {inv.paid_at && (
                            <div className="text-xs text-green-600">
                              Paid {format(new Date(inv.paid_at), "MMM d")}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1">
                            {inv.payment_url && inv.payment_status === "pending" && (
                              <>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => copyLink(inv.payment_url!)}
                                  title="Copy payment link"
                                >
                                  <Copy className="h-4 w-4" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  asChild
                                  title="Open payment link"
                                >
                                  <a
                                    href={inv.payment_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    <ExternalLink className="h-4 w-4" />
                                  </a>
                                </Button>
                              </>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => duplicateInvoice(inv)}
                              title="Duplicate invoice"
                            >
                              <CopyPlus className="h-4 w-4" />
                            </Button>
                            {scheduleOwner && canChangeSendDay(scheduleOwner) && !rentTenants?.has(scheduleOwner.id) && (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => setScheduleTarget(scheduleOwner)}
                                title={
                                  isChild
                                    ? `Change send day (${scheduleOwner.invoice_number})`
                                    : "Change send day"
                                }
                              >
                                <CalendarClock className="h-4 w-4" />
                              </Button>
                            )}
                            {inv.recurring_active && !rentTenants?.has(inv.id) && (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => stopRecurring(inv.id, inv.invoice_number)}
                                title="Stop recurring"
                                className="text-amber-600 hover:text-amber-700"
                              >
                                <Square className="h-4 w-4" />
                              </Button>
                            )}
                            {inv.payment_status === "pending" && !isScheduledTemplate(inv) && (
                              <>
                                <Button variant="ghost" size="icon" onClick={() => openAction(inv, "resend")} title="Resend (new link, old one closed)">
                                  <Send className="h-4 w-4" />
                                </Button>
                                <Button variant="ghost" size="icon" onClick={() => openAction(inv, "mark_paid")} title="Mark paid (offline)">
                                  <BadgeCheck className="h-4 w-4" />
                                </Button>
                              </>
                            )}
                            {inv.payment_status !== "paid" && inv.payment_status !== "void" && inv.payment_status !== "processing" && !inv.paid_at && !rentTenants?.has(inv.id) && (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => openAction(inv, "void")}
                                title="Void invoice"
                                className="text-destructive hover:text-destructive"
                              >
                                <Ban className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <InvoiceActionDialog target={actionTarget} onClose={() => setActionTarget(null)} onDone={refetchAll} />

      <CreateInvoiceDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setDuplicateData(null);
        }}
        onSuccess={() => {
          refetch();
          setDialogOpen(false);
          setDuplicateData(null);
        }}
        initialData={duplicateData}
      />

      <EditRecurringDayDialog
        invoice={scheduleTarget}
        onOpenChange={(open) => {
          if (!open) setScheduleTarget(null);
        }}
        onSuccess={() => {
          setScheduleTarget(null);
          refetch();
        }}
      />
    </div>
  );
}
