import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type {
  Lease,
  LeaseCharge,
  LeaseContact,
  LeaseDocument,
  LeaseOpenItem,
  LeaseSigner,
  LeaseTenant,
} from "@/lib/leases";

export interface LeaseInvoice {
  id: string;
  invoice_number: string;
  title: string;
  amount: number;
  payment_status: string;
  payment_url: string | null;
  customer_email: string;
  customer_name: string | null;
  cc_emails: string[] | null;
  created_at: string;
  paid_at: string | null;
  voided_at: string | null;
  email_sent_at: string | null;
  is_recurring: boolean | null;
  recurring_active: boolean | null;
  recurring_template_only: boolean | null;
  recurring_next_send_at: string | null;
  recurring_parent_id: string | null;
  line_items: { label: string; amount: number }[] | null;
  payment_method_mode: string | null;
  ach_processing_at: string | null;
  paid_offline_method?: string | null;
}

export interface TenantBundle {
  tenant: LeaseTenant;
  leases: Lease[];
  signers: LeaseSigner[];
  contacts: LeaseContact[];
  documents: LeaseDocument[];
  charges: LeaseCharge[];
  openItems: LeaseOpenItem[];
  invoices: LeaseInvoice[];
}

// The lease tables are new and not in the generated Supabase types yet.
const table = (name: string) => supabase.from(name as any);

async function rows<T>(promise: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

const INVOICE_COLUMNS =
  "id, invoice_number, title, amount, payment_status, payment_url, customer_email, customer_name, cc_emails, created_at, paid_at, voided_at, email_sent_at, is_recurring, recurring_active, recurring_template_only, recurring_next_send_at, recurring_parent_id, line_items, payment_method_mode, ach_processing_at, lease_tenant_id, paid_offline_method";

/** Every tenant with everything the list page summarizes. */
export function useLeaseTenants() {
  return useQuery({
    queryKey: ["lease-tenants"],
    queryFn: async () => {
      const [tenants, leases, signers, documents, openItems, invoices, charges] = await Promise.all([
        rows<LeaseTenant>(table("lease_tenants").select("*").order("legal_name")),
        rows<Lease>(table("leases").select("*").order("term_start", { ascending: true })),
        rows<LeaseSigner>(table("lease_signers").select("*")),
        rows<LeaseDocument>(table("lease_documents").select("*")),
        rows<LeaseOpenItem>(table("lease_open_items").select("*").eq("status", "open")),
        rows<LeaseInvoice & { lease_tenant_id: string }>(
          table("invoices").select(INVOICE_COLUMNS).not("lease_tenant_id", "is", null)
        ),
        rows<LeaseCharge>(table("lease_charges").select("*").eq("status", "unbilled")),
      ]);
      return { tenants, leases, signers, documents, openItems, invoices, charges };
    },
  });
}

/** One tenant and all its records. */
export function useLeaseTenant(tenantId: string | undefined) {
  return useQuery({
    queryKey: ["lease-tenant", tenantId],
    enabled: !!tenantId,
    queryFn: async (): Promise<TenantBundle> => {
      const id = tenantId!;
      const { data: tenant, error } = await table("lease_tenants").select("*").eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      if (!tenant) throw new Error("Tenant not found");
      const leases = await rows<Lease>(
        table("leases").select("*").eq("tenant_id", id).order("term_start", { ascending: true })
      );
      const leaseIds = leases.map((l) => l.id);
      const [signers, contacts, documents, charges, openItems, invoices] = await Promise.all([
        leaseIds.length
          ? rows<LeaseSigner>(table("lease_signers").select("*").in("lease_id", leaseIds).order("created_at"))
          : Promise.resolve([] as LeaseSigner[]),
        rows<LeaseContact>(table("lease_contacts").select("*").eq("tenant_id", id).order("created_at")),
        rows<LeaseDocument>(
          table("lease_documents").select("*").eq("tenant_id", id).order("uploaded_at", { ascending: false })
        ),
        rows<LeaseCharge>(
          table("lease_charges").select("*").eq("tenant_id", id).order("charge_date", { ascending: false })
        ),
        rows<LeaseOpenItem>(
          table("lease_open_items").select("*").eq("tenant_id", id).order("created_at", { ascending: true })
        ),
        rows<LeaseInvoice>(
          table("invoices").select(INVOICE_COLUMNS).eq("lease_tenant_id", id).order("created_at", { ascending: false })
        ),
      ]);
      return {
        tenant: tenant as unknown as LeaseTenant,
        leases,
        signers,
        contacts,
        documents,
        charges,
        openItems,
        invoices,
      };
    },
  });
}

export { table as leaseTable };

/**
 * Pending lessee requests (holiday / special hours + socials) per tenant id,
 * so the Leases list and a tenant's Requests tab show what waits for Luis.
 */
export function useLeasePendingRequests() {
  return useQuery({
    queryKey: ["lease-pending-requests"],
    queryFn: async () => {
      const [hours, socials] = await Promise.all([
        rows<{ tenant_id: string }>(table("lease_hours_requests").select("tenant_id").eq("status", "pending")),
        rows<{ tenant_id: string }>(table("lease_social_requests").select("tenant_id").eq("status", "pending")),
      ]);
      const counts: Record<string, number> = {};
      for (const r of [...hours, ...socials]) counts[r.tenant_id] = (counts[r.tenant_id] ?? 0) + 1;
      return counts;
    },
  });
}
