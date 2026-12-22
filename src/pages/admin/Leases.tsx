import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { AlertTriangle, Building2, CalendarClock, ChevronRight, FileSignature, Loader2, Plus } from "lucide-react";
import { useLeasePendingRequests, useLeaseTenants, leaseTable } from "@/hooks/useLeases";
import {
  currentLease,
  formatDay,
  invoiceTotals,
  leaseSignedState,
  money,
  num,
  orlandoToday,
  ordinal,
  type LeaseTenant,
} from "@/lib/leases";
import RecordDialog from "@/components/admin/leases/RecordDialog";
import { TENANT_FIELDS } from "@/components/admin/leases/leaseFields";
import SignedBadge from "@/components/admin/leases/SignedBadge";
import RequestLinkCard from "@/components/admin/leases/RequestLinkCard";
import LeaseCopyCard from "@/components/admin/leases/LeaseCopyCard";

/**
 * Leases (ClickUp 1dfqjx6yp68): every recurring tenant at a glance. Contract
 * state, rent, deposit, what they owe and what is pending. Click a tenant for
 * its page (documents, contacts, invoices, extra charges, open items).
 */
export default function Leases() {
  const { data, isLoading, error, refetch } = useLeaseTenants();
  const { data: pendingByTenant } = useLeasePendingRequests();
  const [newOpen, setNewOpen] = useState(false);
  const navigate = useNavigate();
  const { toast } = useToast();
  const today = orlandoToday();

  const tenants = data?.tenants ?? [];
  const order: Record<LeaseTenant["status"], number> = { active: 0, upcoming: 1, former: 2 };
  const sorted = [...tenants].sort(
    (a, b) => order[a.status] - order[b.status] || a.legal_name.localeCompare(b.legal_name)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Leases</h1>
          <p className="text-sm text-muted-foreground">
            Recurring tenants: contracts, contacts, invoices, extra charges and open items.
          </p>
        </div>
        <Button onClick={() => setNewOpen(true)}>
          <Plus className="h-4 w-4 mr-2" />
          New tenant
        </Button>
      </div>

      <RequestLinkCard />
      <LeaseCopyCard />

      {isLoading && (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading tenants…
        </div>
      )}
      {error && <p className="text-sm text-destructive">Could not load tenants: {(error as Error).message}</p>}
      {!isLoading && !error && sorted.length === 0 && (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">No tenants yet.</CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {sorted.map((tenant) => {
          const leases = (data?.leases ?? []).filter((l) => l.tenant_id === tenant.id);
          const lease = currentLease(leases, today);
          const leaseIds = new Set(leases.map((l) => l.id));
          const signers = (data?.signers ?? []).filter((s) => leaseIds.has(s.lease_id));
          const docs = (data?.documents ?? []).filter((d) => d.tenant_id === tenant.id);
          const items = (data?.openItems ?? []).filter((i) => i.tenant_id === tenant.id);
          const overdue = items.filter((i) => i.due_date && i.due_date < today);
          const invoices = (data?.invoices ?? []).filter((i) => i.lease_tenant_id === tenant.id);
          const totals = invoiceTotals(invoices);
          const unbilled = (data?.charges ?? [])
            .filter((c) => c.tenant_id === tenant.id)
            .reduce((sum, c) => sum + num(c.amount), 0);
          const pending = pendingByTenant?.[tenant.id] ?? 0;
          const unsignedLeases = leases.filter(
            (l) => l.status !== "ended" && leaseSignedState(l, signers, docs) !== "signed"
          );

          return (
            <Link key={tenant.id} to={`/admin/leases/${tenant.id}`} className="block group">
              <Card className="h-full transition-shadow group-hover:shadow-md">
                <CardContent className="p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Building2 className="h-4 w-4 text-muted-foreground shrink-0" />
                        <h2 className="font-semibold truncate">{tenant.dba || tenant.legal_name}</h2>
                      </div>
                      {tenant.dba && <p className="text-xs text-muted-foreground mt-0.5">{tenant.legal_name}</p>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge variant={tenant.status === "active" ? "default" : "secondary"} className="capitalize">
                        {tenant.status}
                      </Badge>
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    </div>
                  </div>

                  {lease ? (
                    <div className="text-sm space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{lease.title}</span>
                        <SignedBadge state={leaseSignedState(lease, signers, docs)} />
                      </div>
                      <p className="text-muted-foreground">
                        {formatDay(lease.term_start)} – {formatDay(lease.term_end)}
                      </p>
                      <p>
                        {money(lease.monthly_rent)}/month
                        {lease.rent_due_day ? `, due on the ${ordinal(lease.rent_due_day)}` : ""} · Deposit{" "}
                        {money(lease.deposit_held)} held of {money(lease.deposit_amount)}
                      </p>
                    </div>
                  ) : (
                    <div className="text-sm space-y-1">
                      <p className="text-muted-foreground">No lease on file.</p>
                      {/* A regular user without a lease (e.g. the venue owner) keeps its schedule in the notes. */}
                      {tenant.notes && <p className="line-clamp-3">{tenant.notes}</p>}
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 text-center">
                    <Stat label="Open invoices" value={money(totals.open)} warn={totals.open > 0} />
                    <Stat label="Unbilled charges" value={money(unbilled)} warn={unbilled > 0} />
                    <Stat label="Open items" value={String(items.length)} warn={overdue.length > 0} />
                  </div>

                  {(unsignedLeases.length > 0 || overdue.length > 0 || pending > 0) && (
                    <div className="space-y-1 text-xs">
                      {pending > 0 && (
                        <p className="flex items-center gap-1.5 text-amber-700 font-medium">
                          <CalendarClock className="h-3.5 w-3.5" />
                          {pending} request{pending === 1 ? "" : "s"} waiting for approval
                        </p>
                      )}
                      {unsignedLeases.map((l) => (
                        <p key={l.id} className="flex items-center gap-1.5 text-amber-700">
                          <FileSignature className="h-3.5 w-3.5" />
                          {l.title}:{" "}
                          {leaseSignedState(l, signers, docs) === "missing_copy"
                            ? "signed copy not uploaded"
                            : leaseSignedState(l, signers, docs) === "draft"
                            ? "draft, not sent"
                            : "not signed"}
                        </p>
                      ))}
                      {overdue.length > 0 && (
                        <p className="flex items-center gap-1.5 text-destructive">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          {overdue.length} overdue: {overdue.map((i) => i.title).slice(0, 2).join("; ")}
                          {overdue.length > 2 ? "…" : ""}
                        </p>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            </Link>
          );
        })}
      </div>

      <RecordDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        title="New tenant"
        fields={TENANT_FIELDS}
        initial={{ status: "upcoming" }}
        submitLabel="Create tenant"
        onSubmit={async (values) => {
          const { data: created, error: insertError } = await leaseTable("lease_tenants")
            .insert(values)
            .select("id")
            .single();
          if (insertError) throw new Error(insertError.message);
          toast({ title: "Tenant created" });
          await refetch();
          navigate(`/admin/leases/${(created as unknown as { id: string }).id}`);
        }}
      />
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-md bg-muted/50 px-2 py-2">
      <p className={`text-sm font-semibold ${warn ? "text-amber-700" : ""}`}>{value}</p>
      <p className="text-[11px] text-muted-foreground">{label}</p>
    </div>
  );
}
