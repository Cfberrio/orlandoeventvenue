import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { usePricing } from "@/hooks/usePricing";
import { useBarPackages } from "@/hooks/useBarPackages";
import { syncToGHL } from "@/hooks/useAdminData";
import { serviceLabel } from "@/lib/serviceCatalog";
import {
  type BarKey,
  type BookingServicesRow,
  describeServicesDelta,
  isUnpaidWebsiteBooking,
  type PackageKey,
  type ServicesForm,
  servicesEditBlockReason,
  servicesFormError,
  servicesFormFromBooking,
  servicesPayload,
} from "@/lib/servicesChange";
import {
  PRICE_DECISION_LABELS,
  type PriceDecision,
  priceDecisionOptions,
  validatePriceDecision,
} from "@/lib/reschedulePrice";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

type Booking = BookingServicesRow & {
  id: string;
  total_amount?: number | string | null;
  balance_amount: number | string | null;
  balance_paid_at: string | null;
  balance_link_expires_at?: string | null;
  deposit_paid_at?: string | null;
};

interface PreviewLine {
  key: string;
  label: string;
  old: number;
  new: number;
}

interface PreviewResponse {
  ok: boolean;
  mode?: "unpaid_reprice" | "review";
  changed?: boolean;
  new_total?: number;
  delta?: number;
  amounts?: {
    old_total?: number;
    lines?: PreviewLine[];
    deposit_amount?: number;
    balance_amount?: number;
    total_amount?: number;
  };
  error?: string;
  message?: string;
}

interface ServicesReview {
  id: string;
  status: string;
  details: {
    delta: number;
    old_total: number;
    new_total: number;
    lines?: PreviewLine[];
    reason?: string | null;
  };
}

async function callServices(body: Record<string, unknown>): Promise<PreviewResponse> {
  const { data, error } = await supabase.functions.invoke("update-booking-services", { body });
  if (!error) return data as PreviewResponse;
  const context = (error as { context?: unknown }).context;
  if (context && typeof (context as Response).json === "function") {
    const parsed = await (context as Response).json().catch(() => null);
    if (parsed && typeof parsed === "object") return parsed as PreviewResponse;
  }
  return { ok: false, error: "network", message: (error as { message?: string }).message ?? String(error) };
}

const money = (n: number | string | null | undefined) => `$${Number(n ?? 0).toFixed(2)}`;

/**
 * E-1 (ClickUp 86e40ach2): "Edit services & bar" for a booking, plus the open
 * price difference left by an edit (charge with an add-on invoice, adjust the
 * balance, record a refund done elsewhere, or waive). Nothing is charged or
 * refunded automatically.
 */
export function EditServicesCard({ booking }: { booking: Booking }) {
  const [open, setOpen] = useState(false);
  const blockReason = servicesEditBlockReason(booking);

  const { data: review } = useQuery({
    queryKey: ["booking-services-review", booking.id],
    queryFn: async (): Promise<ServicesReview | null> => {
      const { data, error } = await supabase
        .from("booking_money_reviews" as never)
        .select("id, status, details")
        .eq("booking_id", booking.id)
        .eq("kind", "services_price")
        .eq("status", "open")
        .order("created_at", { ascending: false })
        .limit(1);
      if (error) throw error;
      return ((data ?? []) as unknown as ServicesReview[])[0] ?? null;
    },
  });

  // An add-on invoice row created for a difference whose Stripe link failed.
  const { data: unsentInvoice } = useQuery({
    queryKey: ["booking-services-unsent-invoice", booking.id],
    queryFn: async (): Promise<{ id: string; total_amount: number } | null> => {
      const { data, error } = await supabase
        .from("booking_addon_invoices" as never)
        .select("id, total_amount")
        .eq("booking_id", booking.id)
        .not("money_review_id", "is", null)
        .eq("payment_status", "pending")
        .is("stripe_session_id", null)
        .order("created_at", { ascending: false })
        .limit(1);
      if (error) return null;
      return ((data ?? []) as unknown as Array<{ id: string; total_amount: number }>)[0] ?? null;
    },
  });

  if (blockReason && !review && !unsentInvoice) return null;

  return (
    <>
      <Card className="border-l-4 border-l-orange-500">
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
            <span>Services & bar after booking</span>
            {!blockReason && (
              <Button variant="ghost" size="sm" onClick={() => setOpen(true)} disabled={!!review}>
                <Pencil className="mr-2 h-3.5 w-3.5" />
                Edit services & bar
              </Button>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {!review && !unsentInvoice && (
            <p className="text-muted-foreground">
              Change the package, package hours, setup, tablecloths or bar. The price is recalculated from the catalog;
              {isUnpaidWebsiteBooking(booking)
                ? " this booking is unpaid, so its total and deposit are updated before the guest pays."
                : " for a paid booking the difference is shown here for you to decide (nothing is charged or refunded automatically)."}
            </p>
          )}
          {review && <ServicesReviewPanel booking={booking} review={review} />}
          {unsentInvoice && <UnsentInvoiceRetry bookingId={booking.id} invoice={unsentInvoice} />}
        </CardContent>
      </Card>
      {!blockReason && <EditServicesDialog open={open} onOpenChange={setOpen} booking={booking} />}
    </>
  );
}

function EditServicesDialog({
  open,
  onOpenChange,
  booking,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  booking: Booking;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { items: catalog } = usePricing();
  const { packages: barPackages } = useBarPackages();
  const [form, setForm] = useState<ServicesForm>(() => servicesFormFromBooking(booking));
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(servicesFormFromBooking(booking));
      setReason("");
      setPreview(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, booking.id]);

  const update = (patch: Partial<ServicesForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setPreview(null);
  };
  const formError = useMemo(() => servicesFormError(form, booking), [form, booking]);

  // check feature
  const check = useCheckFeature([
    { name: "services", ok: !formError, label: "service details", message: formError ?? "Please review the service details." },
  ]);

  useEffect(() => {
    if (open) check.reset();
  }, [open, check.reset]);

  const runPreview = async () => {
    if (busy) return;
    if (!check.run()) return;
    if (formError) return;
    setBusy(true);
    try {
      const res = await callServices({ booking_id: booking.id, action: "preview", services: servicesPayload(form) });
      setPreview(res);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!preview?.ok || !preview.changed || busy) return;
    setBusy(true);
    try {
      const res = await callServices({
        booking_id: booking.id,
        action: "apply",
        services: servicesPayload(form),
        expected_new_total: preview.new_total,
        reason: reason.trim() || null,
      });
      if (!res.ok) {
        toast({ title: "Not saved", description: res.message ?? res.error, variant: "destructive" });
        if (res.error === "price_changed") setPreview(null);
        return;
      }
      toast({
        title: "Services updated",
        description: res.mode === "review" && Math.abs(Number(res.delta ?? 0)) >= 0.01
          ? `${describeServicesDelta(Number(res.delta))}. Decide it on the booking page.`
          : undefined,
      });
      onOpenChange(false);
      queryClient.invalidateQueries();
      void syncToGHL(booking.id);
    } finally {
      setBusy(false);
    }
  };

  const packageOptions: Array<{ key: PackageKey; label: string }> = [
    { key: "none", label: "No package" },
    { key: "basic", label: serviceLabel(catalog, "package_basic") },
    { key: "led", label: serviceLabel(catalog, "package_led") },
    { key: "workshop", label: serviceLabel(catalog, "package_workshop") },
  ];

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit services & bar</DialogTitle>
          <DialogDescription>
            Event window {String(booking.start_time ?? "").slice(0, 5) || "?"} - {String(booking.end_time ?? "").slice(0, 5) || "?"}.
            Package hours must stay inside it.
          </DialogDescription>
        </DialogHeader>
        <CheckField check={check} name="services" className="space-y-4 py-2 text-sm">
          <div className="space-y-2">
            <Label>Production package</Label>
            <Select value={form.package} onValueChange={(v) => update({ package: v as PackageKey })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {packageOptions.map((o) => (
                  <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {form.package !== "none" && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="es-ps">Package start</Label>
                  <Input id="es-ps" type="time" value={form.package_start_time} onChange={(e) => update({ package_start_time: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="es-pe">Package end</Label>
                  <Input id="es-pe" type="time" value={form.package_end_time} onChange={(e) => update({ package_end_time: e.target.value })} />
                </div>
              </div>
            )}
          </div>

          <label className="flex items-center gap-2">
            <Checkbox checked={form.setup_breakdown} onCheckedChange={(v) => update({ setup_breakdown: v === true })} />
            {serviceLabel(catalog, "setup_breakdown")}
          </label>

          <div className="space-y-2">
            <label className="flex items-center gap-2">
              <Checkbox
                checked={form.tablecloths}
                onCheckedChange={(v) => update({ tablecloths: v === true, tablecloth_quantity: v === true ? Math.max(1, form.tablecloth_quantity) : 0 })}
              />
              {serviceLabel(catalog, "tablecloth_rental")}
            </label>
            {form.tablecloths && (
              <Input
                type="number"
                min={1}
                max={10}
                className="max-w-[8rem]"
                value={form.tablecloth_quantity}
                onChange={(e) => update({ tablecloth_quantity: Number(e.target.value) || 0 })}
              />
            )}
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-2">
              <Checkbox
                checked={form.alcohol_served}
                onCheckedChange={(v) => update({
                  alcohol_served: v === true,
                  bartender_start_time: v === true ? form.bartender_start_time : "",
                  bartender_end_time: v === true ? form.bartender_end_time : "",
                })}
              />
              Alcohol served (OEV bartender required)
            </label>
            {form.alcohol_served && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="es-bs">Bartender start</Label>
                  <Input id="es-bs" type="time" value={form.bartender_start_time} onChange={(e) => update({ bartender_start_time: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="es-be">Bartender end</Label>
                  <Input id="es-be" type="time" value={form.bartender_end_time} onChange={(e) => update({ bartender_end_time: e.target.value })} />
                </div>
              </div>
            )}
            <label className="flex items-center gap-2">
              <Checkbox checked={form.bar_setup} onCheckedChange={(v) => update({ bar_setup: v === true })} />
              Bar Setup
            </label>
          </div>

          {/* Legacy per-guest bar packages (retired 2026-12): only for bookings
              sold with one, so the office can still change or remove it. */}
          {booking.bar_package && booking.bar_package !== "none" && (
          <div className="space-y-2">
            <Label>Bar service (old per-guest package)</Label>
            <Select
              value={form.bar_package}
              onValueChange={(v) => update({
                bar_package: v as BarKey,
                bar_guest_count: v === "none" ? null : form.bar_guest_count ?? booking.number_of_guests ?? null,
              })}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No bar service</SelectItem>
                {barPackages.map((bp) => (
                  <SelectItem key={bp.key} value={bp.key}>{bp.label} (${bp.ratePerGuest.toFixed(2)}/guest)</SelectItem>
                ))}
                {form.bar_package !== "none" && !barPackages.some((bp) => bp.key === form.bar_package) && (
                  <SelectItem value={form.bar_package}>{form.bar_package} (turned off in Pricing)</SelectItem>
                )}
              </SelectContent>
            </Select>
            {form.bar_package !== "none" && (
              <div className="space-y-1">
                <Label htmlFor="es-bg">Bar guests</Label>
                <Input
                  id="es-bg"
                  type="number"
                  min={1}
                  className="max-w-[8rem]"
                  value={form.bar_guest_count ?? ""}
                  onChange={(e) => update({ bar_guest_count: e.target.value === "" ? null : Number(e.target.value) })}
                />
              </div>
            )}
          </div>
          )}

          <div className="space-y-1">
            <Label htmlFor="es-reason">Reason (optional, saved in the history)</Label>
            <Textarea id="es-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>

          {preview && !preview.ok && <p className="text-xs text-destructive">{preview.message ?? preview.error}</p>}
          {preview?.ok && !preview.changed && <p className="text-xs text-muted-foreground">Nothing changed.</p>}
          {preview?.ok && preview.changed && (
            <div className="rounded border p-3 space-y-1">
              <p className="font-medium">
                Total {money(preview.amounts?.old_total)} → {money(preview.new_total)} ({describeServicesDelta(Number(preview.delta ?? 0))})
              </p>
              {preview.mode === "unpaid_reprice" ? (
                <p className="text-xs text-muted-foreground">
                  Unpaid booking: the guest will pay a deposit of {money(preview.amounts?.deposit_amount)} on the new total.
                </p>
              ) : (
                <>
                  <ul className="text-xs text-muted-foreground">
                    {(preview.amounts?.lines ?? []).filter((l) => l.old !== l.new).map((l) => (
                      <li key={l.key}>{l.label}: {money(l.old)} → {money(l.new)}</li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">
                    The services change now. The money does not: you decide the difference on the booking page.
                  </p>
                </>
              )}
            </div>
          )}
        </CheckField>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          {!(preview?.ok && preview.changed) ? (
            <Button onClick={runPreview} disabled={busy}>{busy ? "Calculating..." : "Calculate price"}</Button>
          ) : (
            <Button onClick={apply} disabled={busy}>{busy ? "Saving..." : "Save changes"}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ServicesReviewPanel({ booking, review }: { booking: Booking; review: ServicesReview }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const delta = Number(review.details.delta);
  const [decision, setDecision] = useState<PriceDecision | "">("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const options = priceDecisionOptions(delta, booking);
  const problem = validatePriceDecision({ decision, reference, note });

  // check feature
  const check = useCheckFeature([
    { name: "decision", ok: !!decision, label: "price decision", message: "Please choose how to handle the price difference." },
    { name: "reference", ok: decision !== "charged_separately" && decision !== "refunded_separately" || !!reference.trim(), label: "payment or refund reference", message: "Please enter the payment or refund reference." },
    { name: "note", ok: decision !== "waived" || !!note.trim(), label: "waiver reason", message: "Please enter why the difference is waived." },
  ]);

  useEffect(() => {
    check.reset();
  }, [review.id, check.reset]);

  const refresh = () => queryClient.invalidateQueries();

  const sendInvoice = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const { data, error } = await supabase.rpc("admin_create_services_invoice" as never, { p_review_id: review.id } as never);
      if (error) throw error;
      const invoiceId = (data as { invoice_id?: string } | null)?.invoice_id;
      if (!invoiceId) throw new Error("No invoice was created");
      const { error: fnError } = await supabase.functions.invoke("create-addon-invoice", { body: { invoice_id: invoiceId } });
      if (fnError) {
        toast({
          title: "Invoice saved, link not sent",
          description: "Use \"Send link again\" on this card.",
          variant: "destructive",
        });
      } else {
        toast({ title: `Add-on invoice for ${money(delta)} sent to the guest` });
      }
      refresh();
    } catch (error) {
      toast({ title: "Not saved", description: (error as { message?: string })?.message ?? String(error), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const submit = async () => {
    if (saving) return;
    if (!check.run()) return;
    if (problem || !decision) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc("admin_resolve_services_price" as never, {
        p_review_id: review.id,
        p_decision: decision,
        p_reference: reference.trim() || null,
        p_note: note.trim() || null,
      } as never);
      if (error) throw error;
      toast({ title: `Saved: ${PRICE_DECISION_LABELS[decision]}` });
      refresh();
      if (decision === "apply_to_balance") void syncToGHL(booking.id);
    } catch (error) {
      toast({ title: "Not saved", description: (error as { message?: string })?.message ?? String(error), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded border border-amber-300 bg-amber-50 dark:bg-amber-950/20 p-3 space-y-2 text-amber-900 dark:text-amber-200">
      <p className="font-semibold">Services changed: {describeServicesDelta(delta)}</p>
      <p className="text-xs">
        Total as sold {money(review.details.old_total)}; with the new services {money(review.details.new_total)}.
        {delta < 0 ? " Nothing was refunded: record what you decide." : " Nothing was charged yet."}
      </p>
      {(review.details.lines ?? []).filter((l) => l.old !== l.new).length > 0 && (
        <ul className="text-xs">
          {(review.details.lines ?? []).filter((l) => l.old !== l.new).map((l) => (
            <li key={l.key}>{l.label}: {money(l.old)} → {money(l.new)}</li>
          ))}
        </ul>
      )}
      {delta >= 0.5 && (
        <Button size="sm" onClick={sendInvoice} disabled={saving}>
          {saving ? "Working..." : `Send add-on invoice for ${money(delta)}`}
        </Button>
      )}
      <div className="space-y-2 pt-1">
        <CheckField check={check} name="decision" className="space-y-2">
          {options.map((o) => (
            <label key={o.decision} className={`flex items-start gap-2 rounded border bg-background/60 p-2 text-xs ${o.disabledReason ? "opacity-50" : "cursor-pointer"}`}>
              <input
                type="radio"
                name={`services-decision-${review.id}`}
                className="mt-0.5"
                disabled={!!o.disabledReason}
                checked={decision === o.decision}
                onChange={() => setDecision(o.decision)}
              />
              <span>
                <span className="font-medium">
                  {o.decision === "charged_separately" ? "Already charged another way (reference)" : PRICE_DECISION_LABELS[o.decision]}
                </span>
                {o.decision === "apply_to_balance" && !o.disabledReason && (
                  <span className="block">
                    Balance {money(booking.balance_amount)} → {money(Number(booking.balance_amount ?? 0) + delta)}
                  </span>
                )}
                {o.disabledReason && <span className="block">{o.disabledReason}</span>}
              </span>
            </label>
          ))}
        </CheckField>
        {(decision === "charged_separately" || decision === "refunded_separately") && (
          <CheckField check={check} name="reference">
            <Input
              placeholder={decision === "charged_separately" ? "Invoice number or payment reference" : "Stripe refund id, Zelle confirmation, check #"}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </CheckField>
        )}
        {decision && (
          <CheckField check={check} name="note">
            <Textarea
              rows={2}
              placeholder={decision === "waived" ? "Why is the difference waived? (required)" : "Note (optional)"}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </CheckField>
        )}
        <CheckSummary check={check} />
        <Button size="sm" variant="outline" onClick={submit} disabled={saving}>
          {saving ? "Saving..." : "Save decision"}
        </Button>
      </div>
    </div>
  );
}

function UnsentInvoiceRetry({ bookingId, invoice }: { bookingId: string; invoice: { id: string; total_amount: number } }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [sending, setSending] = useState(false);
  const retry = async () => {
    setSending(true);
    try {
      const { error } = await supabase.functions.invoke("create-addon-invoice", { body: { invoice_id: invoice.id } });
      if (error) throw error;
      toast({ title: "Payment link sent" });
      queryClient.invalidateQueries({ queryKey: ["booking-services-unsent-invoice", bookingId] });
      queryClient.invalidateQueries();
    } catch (error) {
      toast({ title: "Link not sent", description: (error as { message?: string })?.message ?? String(error), variant: "destructive" });
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="rounded border border-destructive/40 p-3 space-y-2">
      <p className="text-sm">
        An add-on invoice for {money(invoice.total_amount)} (services change) has no payment link yet.
      </p>
      <Button size="sm" onClick={retry} disabled={sending}>{sending ? "Sending..." : "Send link again"}</Button>
    </div>
  );
}
