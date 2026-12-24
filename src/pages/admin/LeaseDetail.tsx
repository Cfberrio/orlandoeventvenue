import { useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  Mail,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  Upload,
} from "lucide-react";
import { useLeasePendingRequests, useLeaseTenant, leaseTable, type LeaseInvoice } from "@/hooks/useLeases";
import {
  ALLOWED_LEASE_DOC_TYPES,
  CHARGE_TYPE_LABEL,
  allowanceForMonth,
  DOC_TYPE_LABEL,
  LEASE_DOCS_BUCKET,
  LEASE_STATUS_LABEL,
  MAX_LEASE_DOC_BYTES,
  currentLease,
  formatDay,
  invoiceTotals,
  leaseSignedState,
  money,
  num,
  ordinal,
  orlandoToday,
  signatureSummary,
  type DocType,
  type Lease,
  type LeaseCharge,
} from "@/lib/leases";
import RecordDialog, { type FieldDef, type RecordValues } from "@/components/admin/leases/RecordDialog";
import RentBillingBlock from "@/components/admin/leases/RentBillingBlock";
import SignedBadge from "@/components/admin/leases/SignedBadge";
import RequestsTab from "@/components/admin/leases/RequestsTab";
import type { ChargePrefill } from "@/components/admin/leases/HoursRequestsSection";
import { confirmRentChange, getRentStatus } from "@/lib/leaseBilling";
import { manageInvoice } from "@/lib/manageInvoice";
import { openBlankTab } from "@/lib/mobile/openTab";
import {
  CHARGE_FIELDS,
  CONTACT_FIELDS,
  EXTRA_HOURS_FIELDS,
  NEW_CHARGE_FIELDS,
  LEASE_FIELDS,
  OPEN_ITEM_FIELDS,
  SIGNER_FIELDS,
  TENANT_FIELDS,
} from "@/components/admin/leases/leaseFields";
import CreateInvoiceDialog, {
  type InvoiceInitialData,
  type LeaseInvoiceContext,
} from "@/components/admin/CreateInvoiceDialog";
import { CheckField, useCheckFeature } from "@/lib/check-feature";

interface DialogConfig {
  title: string;
  fields: FieldDef[];
  initial: RecordValues;
  submitLabel?: string;
  onSubmit: (values: RecordValues) => Promise<void>;
}

/** Signed date typed as a day -> stored at noon Orlando-ish, read back as a day. */
const dayToTimestamp = (day: string | null) => (day ? `${day}T17:00:00Z` : null);
const timestampToDay = (ts: string | null) => (ts ? orlandoToday(new Date(ts)) : null);

const safeFileName = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[^\w.\- ]+/g, "")
    .replace(/\s+/g, "_")
    .slice(-120) || "file";

export default function LeaseDetail() {
  const { tenantId } = useParams<{ tenantId: string }>();
  const { data, isLoading, error, refetch } = useLeaseTenant(tenantId);
  const { data: pendingByTenant } = useLeasePendingRequests();
  const [searchParams, setSearchParams] = useSearchParams();
  // The request emails link to ?tab=requests; the old name still opens it.
  const tabParam = searchParams.get("tab");
  const tab = tabParam === "socials" ? "requests" : tabParam || "contract";
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const today = orlandoToday();

  const [dialog, setDialog] = useState<DialogConfig | null>(null);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [invoiceInitial, setInvoiceInitial] = useState<InvoiceInitialData | null>(null);
  const [selectedCharges, setSelectedCharges] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const reload = async () => {
    await refetch();
    queryClient.invalidateQueries({ queryKey: ["lease-tenants"] });
    queryClient.invalidateQueries({ queryKey: ["admin-invoices"] });
    queryClient.invalidateQueries({ queryKey: ["lease-rent", tenantId] });
  };

  const lease = useMemo(() => (data ? currentLease(data.leases, today) : null), [data, today]);

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="space-y-3">
        <BackLink />
        <p className="text-sm text-destructive">{(error as Error)?.message ?? "Tenant not found"}</p>
      </div>
    );
  }

  const { tenant, leases, signers, contacts, documents, charges, openItems, invoices } = data;
  const tenantLabel = tenant.dba ? `${tenant.legal_name} (${tenant.dba})` : tenant.legal_name;
  const openCount = openItems.filter((i) => i.status === "open").length;
  const unbilled = charges.filter((c) => c.status === "unbilled");

  // ---------------------------------------------------------------- helpers
  const save = async (
    tableName: string,
    id: string | null,
    values: Record<string, unknown>,
    message: string
  ) => {
    const query = id
      ? leaseTable(tableName).update(values).eq("id", id).select("id")
      : leaseTable(tableName).insert(values).select("id");
    const { data: saved, error: saveError } = await query;
    if (saveError) throw new Error(saveError.message);
    if (!saved || (saved as unknown[]).length === 0) throw new Error("Nothing was saved. Refresh and try again.");
    toast({ title: message });
    await reload();
  };

  const remove = async (tableName: string, id: string, what: string) => {
    if (!window.confirm(`Delete this ${what}? This cannot be undone.`)) return;
    setBusy(id);
    const { error: deleteError } = await leaseTable(tableName).delete().eq("id", id);
    setBusy(null);
    if (deleteError) {
      toast({ title: `Could not delete: ${deleteError.message}`, variant: "destructive" });
      return;
    }
    toast({ title: `${what[0].toUpperCase()}${what.slice(1)} deleted` });
    await reload();
  };

  const quick = async (key: string, run: () => Promise<void>) => {
    setBusy(key);
    try {
      await run();
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : "Could not save", variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  // -------------------------------------------------------------- invoices
  const invoiceRecipients = () => {
    const billing = contacts.filter((c) => c.receives_invoices && c.email);
    const primary = billing[0]?.email ?? "";
    const cc = billing.slice(1).map((c) => c.email!);
    return { primary, cc };
  };

  // Any deposit invoice that is not void (open, ACH in flight, or paid but
  // "Deposit held" not updated yet) hides the deposit quick-add.
  const openDepositInvoice = invoices.some(
    (i) =>
      i.payment_status !== "void" &&
      !i.voided_at &&
      !(i.is_recurring && i.recurring_template_only) &&
      (i.line_items ?? []).some((li) => /deposit/i.test(li.label))
  );

  const invoiceContext: LeaseInvoiceContext = {
    tenantId: tenant.id,
    tenantName: tenant.dba || tenant.legal_name,
    presets: lease
      ? [
          ...(num(lease.monthly_rent) > 0 ? [{ label: "Monthly rent", amount: num(lease.monthly_rent) }] : []),
          // No deposit quick-add while a deposit invoice is still open: it
          // would bill the deposit twice.
          ...(num(lease.deposit_amount) - num(lease.deposit_held) > 0 && !openDepositInvoice
            ? [{ label: "Security deposit", amount: num(lease.deposit_amount) - num(lease.deposit_held) }]
            : []),
          ...(num(lease.extra_hour_rate) > 0 ? [{ label: "Extra hour", amount: num(lease.extra_hour_rate) }] : []),
          ...(num(lease.cleaning_minimum) > 0
            ? [{ label: "Deep clean (minimum)", amount: num(lease.cleaning_minimum) }]
            : []),
        ]
      : [],
  };

  const payFromDeposit = (inv: LeaseInvoice) =>
    quick(`deposit-${inv.id}`, async () => {
      if (
        !window.confirm(
          `Pay ${inv.invoice_number} (${money(inv.amount)}) from the security deposit?\n\n` +
            `The invoice is marked paid, its pay link stops working, the deposit held goes down by ${money(inv.amount)} ` +
            `and an open item asks ${tenant.dba || tenant.legal_name} to top it up within 10 days. No email goes out.`
        )
      )
        return;
      const r = await manageInvoice(supabase, { action: "apply_deposit", kind: "invoice", id: inv.id });
      if (!r.ok) throw new Error(r.error ?? "Could not pay from the deposit");
      toast({
        title: `${inv.invoice_number} paid from the deposit`,
        description: `Deposit held now ${money(r.deposit_held ?? 0)}. Send them a deposit invoice for the difference.`,
      });
      await reload();
    });

  const chargeLabel = (c: LeaseCharge) =>
    `${CHARGE_TYPE_LABEL[c.charge_type]}: ${c.description}${
      num(c.quantity) !== 1 ? ` (${num(c.quantity)} × ${money(c.unit_amount)})` : ""
    }`;

  const openInvoice = (chargeIds: string[] = []) => {
    const { primary, cc } = invoiceRecipients();
    const picked = charges.filter((c) => chargeIds.includes(c.id) && c.status === "unbilled");
    setInvoiceInitial({
      title: picked.length ? `Extra charges - ${tenant.dba || tenant.legal_name}` : "",
      description: null,
      lineItems: [],
      chargeLines: picked.map((c) => ({ chargeId: c.id, label: chargeLabel(c), amount: num(c.amount) })),
      customerEmail: primary,
      customerName: tenantLabel,
      discountType: null,
      discountValue: null,
      paymentMethodMode: "choice",
      ccEmails: cc,
      leaseTenantId: tenant.id,
    });
    setInvoiceOpen(true);
  };

  // ------------------------------------------------------------- dialogs
  const editTenant = () =>
    setDialog({
      title: "Edit tenant",
      fields: TENANT_FIELDS,
      initial: tenant as unknown as RecordValues,
      onSubmit: (v) => save("lease_tenants", tenant.id, v, "Tenant saved"),
    });

  const editLease = (l: Lease | null) =>
    setDialog({
      title: l ? `Edit ${l.title}` : "Add lease",
      fields: LEASE_FIELDS,
      initial: l ? (l as unknown as RecordValues) : { status: "draft", deposit_held: 0 },
      submitLabel: l ? "Save lease" : "Add lease",
      onSubmit: async (v) => {
        if (l?.rent_auto_invoice) {
          const status = await getRentStatus(tenant.id);
          if (status && !confirmRentChange(l, status, v as Partial<Lease>, today)) throw new Error("Not saved.");
        }
        await save(
          "leases",
          l?.id ?? null,
          { ...v, deposit_held: v.deposit_held ?? 0, ...(l ? {} : { tenant_id: tenant.id }) },
          l ? "Lease saved" : "Lease added"
        );
      },
    });

  const editSigner = (leaseId: string, signer: (typeof signers)[number] | null) =>
    setDialog({
      title: signer ? `Edit signer: ${signer.name}` : "Add signer",
      fields: SIGNER_FIELDS,
      initial: signer
        ? ({ ...signer, signed_at: timestampToDay(signer.signed_at) } as unknown as RecordValues)
        : { party: "tenant" },
      onSubmit: (v) =>
        save(
          "lease_signers",
          signer?.id ?? null,
          {
            ...v,
            signed_at: dayToTimestamp((v.signed_at as string | null) ?? null),
            ...(signer ? {} : { lease_id: leaseId }),
          },
          signer ? "Signer saved" : "Signer added"
        ),
    });

  const editContact = (contact: (typeof contacts)[number] | null) =>
    setDialog({
      title: contact ? `Edit contact: ${contact.name}` : "Add contact",
      fields: CONTACT_FIELDS,
      initial: contact ? (contact as unknown as RecordValues) : { receives_invoices: false },
      onSubmit: (v) =>
        save(
          "lease_contacts",
          contact?.id ?? null,
          { ...v, ...(contact ? {} : { tenant_id: tenant.id }) },
          contact ? "Contact saved" : "Contact added"
        ),
    });

  // Extra hours go through add_lease_extra_hours: it uses the free monthly
  // hours first and bills the rest per hour or portion (lease 7.1-7.3).
  const addExtraHours = (prefill?: ChargePrefill, approved = false) =>
    setDialog({
      title: "Add extra hours",
      fields: EXTRA_HOURS_FIELDS,
      initial: {
        charge_date: prefill?.charge_date ?? today,
        quantity: prefill?.quantity ?? null,
        description: prefill?.description ?? "",
        approved,
        notes: null,
      },
      submitLabel: "Add extra hours",
      onSubmit: async (v) => {
        const { data: out, error: rpcError } = await (supabase as unknown as {
          rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
        }).rpc("add_lease_extra_hours", {
          p_tenant: tenant.id,
          p_date: v.charge_date,
          p_hours: v.quantity,
          p_description: v.description,
          p_approved: v.approved === true,
          p_notes: v.notes ?? null,
        });
        if (rpcError) throw new Error(rpcError.message);
        const r = (out ?? {}) as { free_hours?: number; billed_hours?: number; rate?: number; free_left?: number };
        const parts = [
          num(r.free_hours) > 0 ? `${num(r.free_hours)} h free` : null,
          num(r.billed_hours) > 0 ? `${num(r.billed_hours)} h billed at ${money(r.rate ?? 0)}` : null,
        ].filter(Boolean);
        toast({
          title: parts.join(", ") || "Extra hours added",
          description: `${num(r.free_left)} free hours left that month.`,
        });
        await reload();
      },
    });

  const editCharge = (charge: LeaseCharge | null, prefill?: ChargePrefill) => {
    if (!charge && prefill?.charge_type === "extra_hours") {
      // From an approved extra-hours request: approved in advance.
      addExtraHours(prefill, true);
      return;
    }
    setDialog({
      title: charge ? "Edit extra charge" : "Add extra charge",
      fields: charge ? CHARGE_FIELDS : NEW_CHARGE_FIELDS,
      initial: charge
        ? (charge as unknown as RecordValues)
        : {
            charge_type: "cleaning",
            charge_date: today,
            quantity: 1,
            ...prefill,
            unit_amount:
              (prefill?.charge_type ?? "cleaning") === "cleaning" && lease?.cleaning_minimum != null
                ? num(lease.cleaning_minimum)
                : null,
          },
      submitLabel: charge ? "Save charge" : "Add charge",
      onSubmit: async (v) => {
        // A deep clean is never billed below the lease minimum.
        let unit = v.unit_amount as number | null;
        if (!charge && v.charge_type === "cleaning" && lease?.cleaning_minimum != null && unit != null) {
          unit = Math.max(unit, num(lease.cleaning_minimum));
        }
        const values = {
          ...v,
          unit_amount: unit,
          ...(charge ? {} : { tenant_id: tenant.id, lease_id: lease?.id ?? null }),
        };
        if (!charge) {
          await save("lease_charges", null, values, "Charge added");
          return;
        }
        // Only while it is still unbilled/waived: another admin may have put it
        // on an invoice since this page loaded.
        const { data: updated, error: updError } = await leaseTable("lease_charges")
          .update(values)
          .eq("id", charge.id)
          .eq("status", charge.status)
          .select("id");
        if (updError) throw new Error(updError.message);
        if (!updated || (updated as unknown[]).length === 0)
          throw new Error("This charge was invoiced or changed meanwhile. Refresh the page.");
        toast({ title: "Charge saved" });
        await reload();
      },
    });
  };

  const editItem = (item: (typeof openItems)[number] | null) =>
    setDialog({
      title: item ? "Edit open item" : "Add open item",
      fields: OPEN_ITEM_FIELDS,
      initial: item ? (item as unknown as RecordValues) : {},
      onSubmit: (v) =>
        save(
          "lease_open_items",
          item?.id ?? null,
          { ...v, ...(item ? {} : { tenant_id: tenant.id }) },
          item ? "Item saved" : "Item added"
        ),
    });

  // --------------------------------------------------------------- render
  return (
    <div className="space-y-6">
      <BackLink />

      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold">{tenant.dba || tenant.legal_name}</h1>
            <Badge variant={tenant.status === "active" ? "default" : "secondary"} className="capitalize">
              {tenant.status}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {tenant.legal_name}
            {tenant.entity_number ? ` · ${tenant.entity_number}` : ""}
          </p>
          {tenant.address && <p className="text-sm text-muted-foreground">{tenant.address}</p>}
          {tenant.notes && <p className="text-sm max-w-3xl pt-1">{tenant.notes}</p>}
        </div>
        <div className="flex gap-2 shrink-0">
          <Button variant="outline" onClick={editTenant}>
            <Pencil className="h-4 w-4 mr-2" />
            Edit tenant
          </Button>
          <Button onClick={() => openInvoice()}>
            <Send className="h-4 w-4 mr-2" />
            Send invoice
          </Button>
        </div>
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) =>
          setSearchParams(
            (prev) => {
              const next = new URLSearchParams(prev);
              next.set("tab", v);
              return next;
            },
            { replace: true }
          )
        }
      >
        <div className="overflow-x-auto">
          <TabsList>
            <TabsTrigger value="contract">Contract</TabsTrigger>
            <TabsTrigger value="documents">Documents ({documents.length})</TabsTrigger>
            <TabsTrigger value="contacts">Contacts ({contacts.length})</TabsTrigger>
            <TabsTrigger value="invoices">Invoices ({invoices.length})</TabsTrigger>
            <TabsTrigger value="charges">Extra charges{unbilled.length ? ` (${unbilled.length})` : ""}</TabsTrigger>
            <TabsTrigger value="items">Open items ({openCount})</TabsTrigger>
            <TabsTrigger value="requests">
              Requests{pendingByTenant?.[tenant.id] ? ` (${pendingByTenant[tenant.id]} pending)` : ""}
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="requests" className="space-y-4">
          <RequestsTab
            tenant={tenant}
            onTenantChanged={reload}
            onAddCharge={(prefill) => {
              editCharge(null, prefill);
            }}
          />
        </TabsContent>

        {/* ------------------------------------------------------ CONTRACT */}
        <TabsContent value="contract" className="space-y-4">
          {leases.length === 0 && (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground">No lease yet.</CardContent>
            </Card>
          )}
          {[...leases]
            .sort((a, b) => (a.id === lease?.id ? -1 : b.id === lease?.id ? 1 : (b.term_start ?? "").localeCompare(a.term_start ?? "")))
            .map((l) => {
              const leaseSigners = signers.filter((s) => s.lease_id === l.id);
              const summary = signatureSummary(leaseSigners);
              const state = leaseSignedState(l, signers, documents);
              const depositPaidInvoice =
                num(l.deposit_held) < num(l.deposit_amount) &&
                invoices.some(
                  (i) =>
                    i.payment_status === "paid" &&
                    (i.line_items ?? []).some((li) => /deposit/i.test(li.label))
                );
              return (
                <Card key={l.id} className={l.id === lease?.id ? "border-primary/40" : ""}>
                  <CardHeader className="pb-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle className="text-lg">{l.title}</CardTitle>
                        <SignedBadge state={state} />
                        {l.id === lease?.id && <Badge variant="secondary">Current</Badge>}
                      </div>
                      <Button variant="outline" size="sm" onClick={() => editLease(l)}>
                        <Pencil className="h-3.5 w-3.5 mr-1.5" />
                        Edit
                      </Button>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {LEASE_STATUS_LABEL[l.status]} · {formatDay(l.term_start)} – {formatDay(l.term_end)}
                    </p>
                  </CardHeader>
                  <CardContent className="space-y-5">
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <Fact
                        label="Rent"
                        value={`${money(l.monthly_rent)}/mo`}
                        sub={l.rent_due_day ? `Due on the ${ordinal(l.rent_due_day)}` : undefined}
                      />
                      <Fact
                        label="Deposit held"
                        value={money(l.deposit_held)}
                        sub={`of ${money(l.deposit_amount)} required`}
                        warn={num(l.deposit_held) < num(l.deposit_amount)}
                      />
                      <Fact
                        label="Extra hours"
                        value={l.extra_hour_rate != null ? `${money(l.extra_hour_rate)}/hr` : "—"}
                        sub={[
                          l.included_extra_hours ? `${num(l.included_extra_hours)} free/mo` : null,
                          l.extra_hour_rate_unapproved != null &&
                          num(l.extra_hour_rate_unapproved) !== num(l.extra_hour_rate)
                            ? `${money(l.extra_hour_rate_unapproved)}/hr unapproved`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || undefined}
                      />
                      <Fact
                        label="Deep clean minimum"
                        value={l.cleaning_minimum != null ? money(l.cleaning_minimum) : "—"}
                        sub={[
                          num(l.event_price) > 0 ? `${money(l.event_price)} per event` : null,
                          num(l.weekend_social_fee) > 0 ? `${money(l.weekend_social_fee)} per Fri/Sat event` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || undefined}
                      />
                    </div>

                    <RentBillingBlock lease={l} today={today} onChanged={reload} />

                    {depositPaidInvoice && (
                      <p className="text-sm text-amber-700">
                        A deposit invoice is paid. Update "Deposit held" with Edit.
                      </p>
                    )}

                    <div className="grid md:grid-cols-2 gap-4 text-sm">
                      {l.schedule && <TextBlock label="Schedule" text={l.schedule} />}
                      <div className="space-y-1">
                        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Insurance</p>
                        <div className="flex flex-wrap items-center gap-2">
                          {l.insurance_received_at ? (
                            <Badge variant="outline" className="bg-emerald-100 text-emerald-800 border-emerald-200">
                              Certificate received {formatDay(l.insurance_received_at)}
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="bg-red-100 text-red-800 border-red-200">
                              Certificate not received
                            </Badge>
                          )}
                          {l.insurance_expires_at && (
                            <span
                              className={
                                l.insurance_expires_at < today ? "text-destructive" : "text-muted-foreground"
                              }
                            >
                              Expires {formatDay(l.insurance_expires_at)}
                            </span>
                          )}
                        </div>
                        {l.insurance_required && <p className="text-muted-foreground">{l.insurance_required}</p>}
                      </div>
                      {l.terms_notes && <TextBlock label="Other terms" text={l.terms_notes} wide />}
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-medium">
                          Signatures{" "}
                          <span className="text-muted-foreground font-normal">
                            ({summary.signed} of {summary.total} tenant-side signed)
                          </span>
                        </p>
                        <Button variant="ghost" size="sm" onClick={() => editSigner(l.id, null)}>
                          <Plus className="h-3.5 w-3.5 mr-1" />
                          Add signer
                        </Button>
                      </div>
                      <div className="divide-y rounded-md border">
                        {leaseSigners.length === 0 && (
                          <p className="px-3 py-3 text-sm text-muted-foreground">No signers yet.</p>
                        )}
                        {leaseSigners.map((s) => (
                          <div key={s.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5">
                            <div className="min-w-0">
                              <p className="text-sm font-medium">
                                {s.name}
                                <span className="ml-2 text-xs font-normal text-muted-foreground">
                                  {s.party === "venue" ? "OEV" : s.party === "guarantor" ? "Guarantor" : "Tenant"}
                                  {s.role ? ` · ${s.role}` : ""}
                                </span>
                              </p>
                              {s.notes && <p className="text-xs text-muted-foreground">{s.notes}</p>}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {s.signed_at ? (
                                <Badge variant="outline" className="bg-emerald-100 text-emerald-800 border-emerald-200">
                                  Signed {formatDay(timestampToDay(s.signed_at))}
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="bg-red-100 text-red-800 border-red-200">
                                  Not signed
                                </Badge>
                              )}
                              {s.sign_link && (
                                <>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8"
                                    title="Copy e-sign link"
                                    onClick={() => copy(s.sign_link!, toast)}
                                  >
                                    <Copy className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button variant="ghost" size="icon" className="h-8 w-8" title="Open e-sign link" asChild>
                                    <a href={s.sign_link} target="_blank" rel="noreferrer">
                                      <ExternalLink className="h-3.5 w-3.5" />
                                    </a>
                                  </Button>
                                </>
                              )}
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy === s.id}
                                onClick={() =>
                                  quick(s.id, () =>
                                    save(
                                      "lease_signers",
                                      s.id,
                                      { signed_at: s.signed_at ? null : new Date().toISOString() },
                                      s.signed_at ? "Marked not signed" : `${s.name} marked signed`
                                    )
                                  )
                                }
                              >
                                {s.signed_at ? (
                                  <>
                                    <RotateCcw className="h-3.5 w-3.5 mr-1" /> Undo
                                  </>
                                ) : (
                                  <>
                                    <Check className="h-3.5 w-3.5 mr-1" /> Mark signed
                                  </>
                                )}
                              </Button>
                              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => editSigner(l.id, s)}>
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                                disabled={busy === s.id}
                                onClick={() => remove("lease_signers", s.id, "signer")}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                      {summary.complete && state === "missing_copy" && (
                        <p className="text-sm text-amber-700">
                          Everyone signed. Upload the signed copy in Documents and tick "Signed copy" to close it.
                        </p>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          <Button variant="outline" onClick={() => editLease(null)}>
            <Plus className="h-4 w-4 mr-2" />
            Add lease
          </Button>
        </TabsContent>

        {/* ----------------------------------------------------- DOCUMENTS */}
        <TabsContent value="documents" className="space-y-4">
          <DocumentUpload
            tenantId={tenant.id}
            leases={leases}
            defaultLeaseId={lease?.id ?? null}
            userId={user?.id ?? null}
            onDone={reload}
          />
          <Card>
            <CardContent className="p-0 divide-y">
              {documents.length === 0 && (
                <p className="px-4 py-6 text-sm text-center text-muted-foreground">No documents yet.</p>
              )}
              {documents.map((d) => {
                const docLease = leases.find((l) => l.id === d.lease_id);
                return (
                  <div key={d.id} className="flex flex-col md:flex-row md:items-center justify-between gap-2 px-4 py-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <FileText className="h-5 w-5 text-muted-foreground shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium break-all">{d.file_name}</p>
                        <p className="text-xs text-muted-foreground">
                          {DOC_TYPE_LABEL[d.doc_type]}
                          {docLease ? ` · ${docLease.title}` : ""}
                          {d.size_bytes ? ` · ${(d.size_bytes / 1024 / 1024).toFixed(1)} MB` : ""} · Uploaded{" "}
                          {formatDay(timestampToDay(d.uploaded_at))}
                        </p>
                        {d.notes && <p className="text-xs text-muted-foreground">{d.notes}</p>}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {d.doc_type === "agreement" && (
                        <Badge
                          variant="outline"
                          className={
                            d.is_signed
                              ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                              : "bg-slate-100 text-slate-700 border-slate-200"
                          }
                        >
                          {d.is_signed ? "Signed copy" : "Unsigned"}
                        </Badge>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy === d.id}
                        onClick={() => quick(d.id, () => openDocument(d.storage_path))}
                      >
                        <ExternalLink className="h-3.5 w-3.5 mr-1" /> Open
                      </Button>
                      {d.doc_type === "agreement" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy === d.id}
                          onClick={() =>
                            quick(d.id, () =>
                              save(
                                "lease_documents",
                                d.id,
                                { is_signed: !d.is_signed },
                                d.is_signed ? "Marked as unsigned copy" : "Marked as signed copy"
                              )
                            )
                          }
                        >
                          {d.is_signed ? "Mark unsigned" : "Mark signed copy"}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        disabled={busy === d.id}
                        onClick={() =>
                          quick(d.id, async () => {
                            if (!window.confirm(`Delete ${d.file_name}? The file is removed for good.`)) return;
                            const { error: rmError } = await supabase.storage
                              .from(LEASE_DOCS_BUCKET)
                              .remove([d.storage_path]);
                            if (rmError) throw new Error(`Could not delete the file: ${rmError.message}`);
                            const { error: rowError } = await leaseTable("lease_documents").delete().eq("id", d.id);
                            if (rowError) throw new Error(rowError.message);
                            toast({ title: "Document deleted" });
                            await reload();
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ------------------------------------------------------ CONTACTS */}
        <TabsContent value="contacts" className="space-y-4">
          <div className="flex justify-between items-center">
            <p className="text-sm text-muted-foreground">
              Invoices go to the first contact marked "Gets invoices"; the others with that mark are copied.
            </p>
            <Button variant="outline" size="sm" onClick={() => editContact(null)}>
              <Plus className="h-3.5 w-3.5 mr-1" /> Add contact
            </Button>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {contacts.length === 0 && <p className="text-sm text-muted-foreground">No contacts yet.</p>}
            {contacts.map((c) => {
              const billingIndex = contacts.filter((x) => x.receives_invoices && x.email).findIndex((x) => x.id === c.id);
              return (
                <Card key={c.id}>
                  <CardContent className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-medium">{c.name}</p>
                        {c.role && <p className="text-xs text-muted-foreground">{c.role}</p>}
                      </div>
                      <div className="flex items-center gap-1">
                        {billingIndex === 0 && <Badge>Invoices to</Badge>}
                        {billingIndex > 0 && <Badge variant="secondary">Invoice cc</Badge>}
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => editContact(c)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          disabled={busy === c.id}
                          onClick={() => remove("lease_contacts", c.id, "contact")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                    {c.email && (
                      <a href={`mailto:${c.email}`} className="flex items-center gap-2 text-sm hover:underline break-all">
                        <Mail className="h-3.5 w-3.5 shrink-0" /> {c.email}
                      </a>
                    )}
                    {c.phone && (
                      <a href={`tel:${c.phone.replace(/[^\d+]/g, "")}`} className="flex items-center gap-2 text-sm hover:underline">
                        <Phone className="h-3.5 w-3.5 shrink-0" /> {c.phone}
                      </a>
                    )}
                    {c.notes && <p className="text-xs text-muted-foreground">{c.notes}</p>}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </TabsContent>

        {/* ------------------------------------------------------ INVOICES */}
        <TabsContent value="invoices" className="space-y-4">
          <InvoicesSection
            invoices={invoices}
            onSend={() => openInvoice()}
            depositHeld={lease ? num(lease.deposit_held) : 0}
            busy={busy}
            onPayFromDeposit={payFromDeposit}
          />
        </TabsContent>

        {/* ------------------------------------------------------- CHARGES */}
        <TabsContent value="charges" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              Extra hours, deep cleans, damage and other charges outside the rent. Tick unbilled charges to invoice them.
            </p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => addExtraHours()} disabled={!lease}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Add extra hours
              </Button>
              <Button variant="outline" size="sm" onClick={() => editCharge(null)}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Add charge
              </Button>
              <Button
                size="sm"
                disabled={selectedCharges.length === 0}
                onClick={() => {
                  openInvoice(selectedCharges);
                }}
              >
                <Send className="h-3.5 w-3.5 mr-1" />
                Invoice selected
                {selectedCharges.length
                  ? ` (${money(
                      charges.filter((c) => selectedCharges.includes(c.id)).reduce((s, c) => s + num(c.amount), 0)
                    )})`
                  : ""}
              </Button>
            </div>
          </div>
          <Card>
            <CardContent className="p-0 divide-y">
              {charges.length === 0 && (
                <p className="px-4 py-6 text-sm text-center text-muted-foreground">No extra charges yet.</p>
              )}
              {charges.map((c) => {
                const inv = invoices.find((i) => i.id === c.invoice_id);
                return (
                  <div key={c.id} className="flex flex-col md:flex-row md:items-center justify-between gap-2 px-4 py-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <Checkbox
                        className="mt-1"
                        disabled={c.status !== "unbilled"}
                        checked={selectedCharges.includes(c.id)}
                        onCheckedChange={(checked) =>
                          setSelectedCharges((prev) =>
                            checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)
                          )
                        }
                        aria-label={`Select ${c.description}`}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium">
                          {CHARGE_TYPE_LABEL[c.charge_type]}: {c.description}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatDay(c.charge_date)} · {num(c.quantity)} × {money(c.unit_amount)}
                          {c.notes ? ` · ${c.notes}` : ""}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <span className="text-sm font-semibold w-24 text-right">{money(c.amount)}</span>
                      {c.status === "invoiced" ? (
                        <Badge variant="outline" className="bg-blue-100 text-blue-800 border-blue-200">
                          {inv ? `On ${inv.invoice_number}` : "Invoiced"}
                        </Badge>
                      ) : c.status === "waived" ? (
                        c.allowance ? null : <Badge variant="secondary">Waived</Badge>
                      ) : (
                        <Badge variant="outline" className="bg-amber-100 text-amber-800 border-amber-200">
                          Unbilled
                        </Badge>
                      )}
                      {c.allowance && (
                        <Badge variant="outline" className="bg-emerald-100 text-emerald-800 border-emerald-200">
                          Free hours
                        </Badge>
                      )}
                      {c.status !== "invoiced" && (
                        <>
                          {!c.allowance && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy === c.id}
                            onClick={() =>
                              quick(c.id, async () => {
                                setSelectedCharges((prev) => prev.filter((id) => id !== c.id));
                                const { data: updated, error: updError } = await leaseTable("lease_charges")
                                  .update({ status: c.status === "waived" ? "unbilled" : "waived" })
                                  .eq("id", c.id)
                                  .eq("status", c.status)
                                  .select("id");
                                if (updError) throw new Error(updError.message);
                                if (!updated || (updated as unknown[]).length === 0)
                                  throw new Error("This charge changed. Refresh and try again.");
                                toast({ title: c.status === "waived" ? "Charge back to unbilled" : "Charge waived" });
                                await reload();
                              })
                            }
                          >
                            {c.status === "waived" ? "Unwaive" : "Waive"}
                          </Button>
                          )}
                          {!c.allowance && (
                          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => editCharge(c)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            disabled={busy === c.id}
                            onClick={() =>
                              quick(c.id, async () => {
                                // Extra hours entered together (free part + billed part) go
                                // together, or the free hours would be handed out twice.
                                const group = c.session_id ? charges.filter((x) => x.session_id === c.session_id) : [c];
                                if (group.some((x) => x.status === "invoiced"))
                                  throw new Error("Part of this extra-hours entry is on an invoice. Void that invoice first.");
                                const ids = group.map((x) => x.id);
                                if (
                                  !window.confirm(
                                    group.length > 1
                                      ? "Delete this extra-hours entry (its free and billed parts)? This cannot be undone."
                                      : "Delete this charge? This cannot be undone."
                                  )
                                )
                                  return;
                                setSelectedCharges((prev) => prev.filter((id) => !ids.includes(id)));
                                const { data: deleted, error: delError } = await leaseTable("lease_charges")
                                  .delete()
                                  .in("id", ids)
                                  .neq("status", "invoiced")
                                  .select("id");
                                if (delError) throw new Error(delError.message);
                                if (!deleted || (deleted as unknown[]).length !== ids.length) {
                                  await reload();
                                  throw new Error("Part of this was invoiced meanwhile. Check the charges and refresh.");
                                }
                                toast({ title: group.length > 1 ? "Extra hours deleted" : "Charge deleted" });
                                await reload();
                              })
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
          {lease && (
            <p className="text-xs text-muted-foreground">
              From the lease: extra hour {lease.extra_hour_rate != null ? money(lease.extra_hour_rate) : "—"}
              {lease.extra_hour_rate_unapproved != null ? ` (unapproved ${money(lease.extra_hour_rate_unapproved)})` : ""}
              {lease.included_extra_hours ? `, first ${num(lease.included_extra_hours)} hours each month free` : ""}
              {lease.cleaning_minimum != null ? `; deep clean minimum ${money(lease.cleaning_minimum)}` : ""}
              {num(lease.weekend_social_fee) > 0
                ? `; ${money(lease.weekend_social_fee)} cleaning fee per Friday or Saturday event, added when you approve it`
                : ""}
              .
              {num(lease.included_extra_hours) > 0 &&
                (() => {
                  const a = allowanceForMonth(charges, lease.included_extra_hours, today);
                  return ` Free hours this month: ${a.used} of ${a.included} used, ${a.left} left.`;
                })()}
            </p>
          )}
        </TabsContent>

        {/* ---------------------------------------------------- OPEN ITEMS */}
        <TabsContent value="items" className="space-y-4">
          <div className="flex justify-end">
            <Button variant="outline" size="sm" onClick={() => editItem(null)}>
              <Plus className="h-3.5 w-3.5 mr-1" /> Add item
            </Button>
          </div>
          <Card>
            <CardContent className="p-0 divide-y">
              {openItems.length === 0 && (
                <p className="px-4 py-6 text-sm text-center text-muted-foreground">Nothing pending.</p>
              )}
              {[...openItems]
                .sort((a, b) =>
                  a.status !== b.status
                    ? a.status === "open"
                      ? -1
                      : 1
                    : (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")
                )
                .map((item) => {
                  const overdue = item.status === "open" && !!item.due_date && item.due_date < today;
                  return (
                    <div key={item.id} className="flex items-start justify-between gap-3 px-4 py-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <Checkbox
                          className="mt-1"
                          checked={item.status === "done"}
                          disabled={busy === item.id}
                          onCheckedChange={(checked) =>
                            quick(item.id, () =>
                              save(
                                "lease_open_items",
                                item.id,
                                {
                                  status: checked ? "done" : "open",
                                  completed_at: checked ? new Date().toISOString() : null,
                                },
                                checked ? "Marked done" : "Reopened"
                              )
                            )
                          }
                          aria-label={`Done: ${item.title}`}
                        />
                        <div className="min-w-0">
                          <p className={`text-sm ${item.status === "done" ? "line-through text-muted-foreground" : "font-medium"}`}>
                            {item.title}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {item.owner ? `${item.owner} · ` : ""}
                            {item.due_date ? (
                              <span className={overdue ? "text-destructive font-medium" : ""}>
                                {overdue ? "Overdue, was due " : "Due "}
                                {formatDay(item.due_date)}
                              </span>
                            ) : (
                              "No due date"
                            )}
                            {item.status === "done" && item.completed_at
                              ? ` · Done ${formatDay(timestampToDay(item.completed_at))}`
                              : ""}
                          </p>
                          {item.notes && <p className="text-xs text-muted-foreground">{item.notes}</p>}
                        </div>
                      </div>
                      <div className="flex gap-1 shrink-0">
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => editItem(item)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          disabled={busy === item.id}
                          onClick={() => remove("lease_open_items", item.id, "item")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {dialog && (
        <RecordDialog
          open={!!dialog}
          onOpenChange={(o) => !o && setDialog(null)}
          title={dialog.title}
          fields={dialog.fields}
          initial={dialog.initial}
          submitLabel={dialog.submitLabel}
          onSubmit={dialog.onSubmit}
        />
      )}

      <CreateInvoiceDialog
        open={invoiceOpen}
        onOpenChange={setInvoiceOpen}
        initialData={invoiceInitial}
        leaseContext={invoiceContext}
        onSuccess={() => {
          setInvoiceOpen(false);
          setSelectedCharges([]);
          reload();
        }}
      />
    </div>
  );
}

// ------------------------------------------------------------------ pieces

function BackLink() {
  return (
    <Link to="/admin/leases" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" /> All leases
    </Link>
  );
}

function Fact({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <div className="rounded-md bg-muted/50 px-3 py-2.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`font-semibold ${warn ? "text-amber-700" : ""}`}>{value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function TextBlock({ label, text, wide }: { label: string; text: string; wide?: boolean }) {
  return (
    <div className={`space-y-1 ${wide ? "md:col-span-2" : ""}`}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="whitespace-pre-line">{text}</p>
    </div>
  );
}

function copy(text: string, toast: ReturnType<typeof useToast>["toast"]) {
  navigator.clipboard.writeText(text).then(
    () => toast({ title: "Link copied" }),
    () => toast({ title: "Could not copy", variant: "destructive" })
  );
}

async function openDocument(path: string) {
  // Open the tab synchronously so the browser does not block it as a popup.
  const tab = openBlankTab();
  const { data, error } = await supabase.storage.from(LEASE_DOCS_BUCKET).createSignedUrl(path, 600);
  if (error || !data?.signedUrl) {
    tab?.close();
    throw new Error(`Could not open the file: ${error?.message ?? "no link"}`);
  }
  if (tab) tab.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}

const STATUS_BADGE: Record<string, { label: string; className: string }> = {
  paid: { label: "Paid", className: "bg-emerald-100 text-emerald-800 border-emerald-200" },
  pending: { label: "Open", className: "bg-amber-100 text-amber-800 border-amber-200" },
  void: { label: "Void", className: "bg-slate-100 text-slate-600 border-slate-200" },
};

function InvoicesSection({
  invoices,
  onSend,
  depositHeld,
  busy,
  onPayFromDeposit,
}: {
  invoices: LeaseInvoice[];
  onSend: () => void;
  depositHeld: number;
  busy: string | null;
  onPayFromDeposit: (inv: LeaseInvoice) => void;
}) {
  const { toast } = useToast();
  const totals = invoiceTotals(invoices);
  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex gap-3">
          <div className="rounded-md bg-muted/50 px-3 py-2">
            <p className="text-xs text-muted-foreground">Open</p>
            <p className={`font-semibold ${totals.open > 0 ? "text-amber-700" : ""}`}>{money(totals.open)}</p>
          </div>
          <div className="rounded-md bg-muted/50 px-3 py-2">
            <p className="text-xs text-muted-foreground">Paid</p>
            <p className="font-semibold">{money(totals.paid)}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link to="/admin/invoices">Void / resend / mark paid on Invoices</Link>
          </Button>
          <Button size="sm" onClick={onSend}>
            <Send className="h-3.5 w-3.5 mr-1" /> Send invoice
          </Button>
        </div>
      </div>
      <Card>
        <CardContent className="p-0 divide-y">
          {invoices.length === 0 && (
            <p className="px-4 py-6 text-sm text-center text-muted-foreground">No invoices yet.</p>
          )}
          {invoices.map((inv) => {
            const template = inv.is_recurring && inv.recurring_template_only;
            const status = inv.voided_at ? "void" : inv.payment_status;
            const badge = template
              ? { label: "Recurring template", className: "bg-violet-100 text-violet-800 border-violet-200" }
              : inv.ach_processing_at && status !== "paid"
              ? { label: "ACH processing", className: "bg-blue-100 text-blue-800 border-blue-200" }
              : STATUS_BADGE[status] ?? { label: status, className: "" };
            return (
              <div key={inv.id} className="flex flex-col md:flex-row md:items-center justify-between gap-2 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {inv.invoice_number} · {inv.title}
                  </p>
                  <p className="text-xs text-muted-foreground break-all">
                    {formatDay(timestampToDay(inv.created_at))} · to {inv.customer_email}
                    {inv.cc_emails && inv.cc_emails.length > 0 ? `, cc ${inv.cc_emails.join(", ")}` : ""}
                    {inv.is_recurring && inv.recurring_active && inv.recurring_next_send_at
                      ? ` · next send ${formatDay(timestampToDay(inv.recurring_next_send_at))}`
                      : ""}
                    {inv.paid_at ? ` · paid ${formatDay(timestampToDay(inv.paid_at))}` : ""}
                    {inv.paid_offline_method === "deposit" ? " from the deposit" : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-sm font-semibold">{money(inv.amount)}</span>
                  <Badge variant="outline" className={badge.className}>
                    {badge.label}
                  </Badge>
                  {status === "pending" &&
                    !template &&
                    !inv.ach_processing_at &&
                    !(inv.line_items ?? []).some((li) => /deposit/i.test(li.label)) &&
                    depositHeld >= num(inv.amount) && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy === `deposit-${inv.id}`}
                        title="Unpaid when due? Take it from the security deposit (lease 6.5 and 7.5)."
                        onClick={() => onPayFromDeposit(inv)}
                      >
                        Pay from deposit
                      </Button>
                    )}
                  {inv.payment_url && status === "pending" && !template && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      title="Copy pay link"
                      onClick={() => copy(inv.payment_url!, toast)}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </>
  );
}

function DocumentUpload({
  tenantId,
  leases,
  defaultLeaseId,
  userId,
  onDone,
}: {
  tenantId: string;
  leases: Lease[];
  defaultLeaseId: string | null;
  userId: string | null;
  onDone: () => Promise<void>;
}) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [docType, setDocType] = useState<DocType>("agreement");
  const [leaseId, setLeaseId] = useState<string>(defaultLeaseId ?? "");
  const [signed, setSigned] = useState(false);
  const [uploading, setUploading] = useState(false);

  const filesOk =
    files.length > 0 &&
    files.every(
      (file) => file.size <= MAX_LEASE_DOC_BYTES && (!file.type || ALLOWED_LEASE_DOC_TYPES.includes(file.type)),
    );
  const fileMessage =
    files.length === 0
      ? "Please choose at least one document."
      : files.some((file) => file.size > MAX_LEASE_DOC_BYTES)
        ? "Please choose files no larger than 25 MB."
        : "Please choose PDF, Word, or image files.";

  // check feature
  const check = useCheckFeature([
    { name: "files", ok: filesOk, label: "documents", message: fileMessage },
  ]);

  const upload = async () => {
    if (uploading) return;
    if (!check.run()) return;
    if (files.length === 0) return;
    for (const f of files) {
      if (f.size > MAX_LEASE_DOC_BYTES) return;
      if (f.type && !ALLOWED_LEASE_DOC_TYPES.includes(f.type)) return;
    }
    setUploading(true);
    let done = 0;
    try {
      for (const f of files) {
        const path = `${tenantId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safeFileName(f.name)}`;
        const contentType = f.type || (f.name.toLowerCase().endsWith(".docx")
          ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          : f.name.toLowerCase().endsWith(".pdf")
          ? "application/pdf"
          : "application/octet-stream");
        const { error: upError } = await supabase.storage
          .from(LEASE_DOCS_BUCKET)
          .upload(path, f, { contentType, upsert: false });
        if (upError) throw new Error(`${f.name}: ${upError.message}`);
        const { error: rowError } = await leaseTable("lease_documents").insert({
          tenant_id: tenantId,
          lease_id: leaseId || null,
          file_name: f.name,
          storage_path: path,
          content_type: contentType,
          size_bytes: f.size,
          doc_type: docType,
          is_signed: docType === "agreement" ? signed : false,
          uploaded_by: userId,
        });
        if (rowError) {
          await supabase.storage.from(LEASE_DOCS_BUCKET).remove([path]);
          throw new Error(`${f.name}: ${rowError.message}`);
        }
        done++;
      }
      toast({ title: `${done} document${done === 1 ? "" : "s"} uploaded` });
      check.reset();
      setFiles([]);
      setSigned(false);
      if (fileRef.current) fileRef.current.value = "";
      await onDone();
    } catch (e) {
      toast({
        title: e instanceof Error ? e.message : "Upload failed",
        description: done ? `${done} uploaded before the error.` : undefined,
        variant: "destructive",
      });
      await onDone();
    } finally {
      setUploading(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Upload documents</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 md:grid-cols-4 md:items-end">
        <CheckField check={check} name="files" className="space-y-1.5 md:col-span-2">
          <Label htmlFor="lease-doc-files">Files (PDF, Word or image, 25 MB max)</Label>
          <Input
            id="lease-doc-files"
            ref={fileRef}
            type="file"
            multiple
            accept=".pdf,.doc,.docx,image/*"
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            disabled={uploading}
          />
        </CheckField>
        <div className="space-y-1.5">
          <Label htmlFor="lease-doc-type">Type</Label>
          <select
            id="lease-doc-type"
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={docType}
            onChange={(e) => setDocType(e.target.value as DocType)}
            disabled={uploading}
          >
            {Object.entries(DOC_TYPE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="lease-doc-lease">Lease</Label>
          <select
            id="lease-doc-lease"
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={leaseId}
            onChange={(e) => setLeaseId(e.target.value)}
            disabled={uploading}
          >
            <option value="">Tenant (no lease)</option>
            {leases.map((l) => (
              <option key={l.id} value={l.id}>
                {l.title}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2 md:col-span-3">
          {docType === "agreement" && (
            <>
              <Checkbox
                id="lease-doc-signed"
                checked={signed}
                onCheckedChange={(c) => setSigned(c === true)}
                disabled={uploading}
              />
              <Label htmlFor="lease-doc-signed" className="cursor-pointer">
                Signed copy (fully signed by everyone)
              </Label>
            </>
          )}
        </div>
        <Button onClick={upload} disabled={uploading}>
          {uploading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}
          Upload{files.length > 1 ? ` ${files.length}` : ""}
        </Button>
      </CardContent>
    </Card>
  );
}

