-- Leases: recurring tenants of the venue (ClickUp 1dfqjx6yp68, Luis 2026-12-09).
--
-- One place per tenant for lease contracts (files + who has signed), contacts,
-- invoices, extra charges and open items. Invoices are still the existing
-- public.invoices rows (same Stripe /pay flow, same create-invoice function);
-- they get two new columns:
--   * lease_tenant_id: which tenant the invoice belongs to (Leases page lists it)
--   * cc_emails:      extra recipients copied on the invoice email (create-invoice)
--
-- Admin only. Staff and guests have no access to any of these tables or files.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lease_tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legal_name text NOT NULL,
  dba text,
  entity_number text,
  address text,
  status text NOT NULL DEFAULT 'active',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lease_tenants_status_check CHECK (status IN ('upcoming', 'active', 'former')),
  CONSTRAINT lease_tenants_name_check CHECK (length(btrim(legal_name)) > 0)
);

CREATE TABLE IF NOT EXISTS public.leases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.lease_tenants(id) ON DELETE CASCADE,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  term_start date,
  term_end date,
  monthly_rent numeric(10,2),
  rent_due_day smallint,
  deposit_amount numeric(10,2),
  deposit_held numeric(10,2) NOT NULL DEFAULT 0,
  schedule text,
  extra_hour_rate numeric(10,2),
  extra_hour_rate_unapproved numeric(10,2),
  included_extra_hours numeric(6,2),
  cleaning_minimum numeric(10,2),
  terms_notes text,
  insurance_required text,
  insurance_received_at date,
  insurance_expires_at date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT leases_status_check CHECK (status IN ('draft', 'out_for_signature', 'signed', 'ended')),
  CONSTRAINT leases_due_day_check CHECK (rent_due_day IS NULL OR rent_due_day BETWEEN 1 AND 28),
  CONSTRAINT leases_term_check CHECK (term_start IS NULL OR term_end IS NULL OR term_end >= term_start),
  CONSTRAINT leases_money_check CHECK (
    coalesce(monthly_rent, 0) >= 0 AND coalesce(deposit_amount, 0) >= 0 AND deposit_held >= 0
    AND coalesce(extra_hour_rate, 0) >= 0 AND coalesce(extra_hour_rate_unapproved, 0) >= 0
    AND coalesce(cleaning_minimum, 0) >= 0
  )
);
CREATE INDEX IF NOT EXISTS leases_tenant_idx ON public.leases(tenant_id);

-- Each person who must sign a lease, tracked separately (Delia and Raúl sign
-- the D&R lease on their own links).
CREATE TABLE IF NOT EXISTS public.lease_signers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE CASCADE,
  name text NOT NULL,
  role text,
  party text NOT NULL DEFAULT 'tenant',
  email text,
  sign_link text,
  signed_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lease_signers_party_check CHECK (party IN ('tenant', 'venue', 'guarantor'))
);
CREATE INDEX IF NOT EXISTS lease_signers_lease_idx ON public.lease_signers(lease_id);

CREATE TABLE IF NOT EXISTS public.lease_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.lease_tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  role text,
  email text,
  phone text,
  receives_invoices boolean NOT NULL DEFAULT false,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lease_contacts_email_check CHECK (email IS NULL OR email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
CREATE INDEX IF NOT EXISTS lease_contacts_tenant_idx ON public.lease_contacts(tenant_id);

CREATE TABLE IF NOT EXISTS public.lease_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.lease_tenants(id) ON DELETE CASCADE,
  lease_id uuid REFERENCES public.leases(id) ON DELETE SET NULL,
  file_name text NOT NULL,
  storage_path text NOT NULL UNIQUE,
  content_type text,
  size_bytes bigint,
  doc_type text NOT NULL DEFAULT 'agreement',
  is_signed boolean NOT NULL DEFAULT false,
  notes text,
  uploaded_by uuid,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lease_documents_type_check CHECK (doc_type IN ('agreement', 'exhibit', 'summary', 'insurance', 'other'))
);
CREATE INDEX IF NOT EXISTS lease_documents_tenant_idx ON public.lease_documents(tenant_id);

-- Charges outside the monthly rent (extra hours, deep clean, damage...).
-- unbilled -> invoiced (invoice_id set when it goes out on an invoice) or waived.
CREATE TABLE IF NOT EXISTS public.lease_charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.lease_tenants(id) ON DELETE CASCADE,
  lease_id uuid REFERENCES public.leases(id) ON DELETE SET NULL,
  charge_date date NOT NULL DEFAULT (now() AT TIME ZONE 'America/New_York')::date,
  charge_type text NOT NULL,
  description text NOT NULL,
  quantity numeric(10,2) NOT NULL DEFAULT 1,
  unit_amount numeric(10,2) NOT NULL,
  amount numeric(10,2) GENERATED ALWAYS AS (round(quantity * unit_amount, 2)) STORED,
  status text NOT NULL DEFAULT 'unbilled',
  invoice_id uuid REFERENCES public.invoices(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lease_charges_type_check CHECK (charge_type IN ('extra_hours', 'cleaning', 'damage', 'late_fee', 'other')),
  CONSTRAINT lease_charges_status_check CHECK (status IN ('unbilled', 'invoiced', 'waived')),
  CONSTRAINT lease_charges_amount_check CHECK (quantity > 0 AND unit_amount >= 0),
  CONSTRAINT lease_charges_invoiced_check CHECK (status <> 'invoiced' OR invoice_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS lease_charges_tenant_idx ON public.lease_charges(tenant_id);
CREATE INDEX IF NOT EXISTS lease_charges_invoice_idx ON public.lease_charges(invoice_id);

-- Things owed by or to the tenant that are not money (insurance certificate,
-- event reports, storage assignment...).
CREATE TABLE IF NOT EXISTS public.lease_open_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.lease_tenants(id) ON DELETE CASCADE,
  title text NOT NULL,
  due_date date,
  owner text,
  status text NOT NULL DEFAULT 'open',
  notes text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lease_open_items_status_check CHECK (status IN ('open', 'done'))
);
CREATE INDEX IF NOT EXISTS lease_open_items_tenant_idx ON public.lease_open_items(tenant_id);

-- ---------------------------------------------------------------------------
-- 2. Invoices: tenant link + cc recipients
-- ---------------------------------------------------------------------------
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS lease_tenant_id uuid REFERENCES public.lease_tenants(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cc_emails text[] NOT NULL DEFAULT '{}'::text[];

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_cc_emails_max') THEN
    ALTER TABLE public.invoices
      ADD CONSTRAINT invoices_cc_emails_max CHECK (coalesce(array_length(cc_emails, 1), 0) <= 5);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS invoices_lease_tenant_idx ON public.invoices(lease_tenant_id)
  WHERE lease_tenant_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. updated_at
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS lease_tenants_updated_at ON public.lease_tenants;
CREATE TRIGGER lease_tenants_updated_at BEFORE UPDATE ON public.lease_tenants
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS leases_updated_at ON public.leases;
CREATE TRIGGER leases_updated_at BEFORE UPDATE ON public.leases
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- 4. RLS: admin only
-- ---------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lease_tenants', 'leases', 'lease_signers', 'lease_contacts',
                           'lease_documents', 'lease_charges', 'lease_open_items']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    EXECUTE format('DROP POLICY IF EXISTS "Admin manages %s" ON public.%I', t, t);
    EXECUTE format(
      'CREATE POLICY "Admin manages %s" ON public.%I FOR ALL TO authenticated '
      'USING (public.has_role(auth.uid(), ''admin''::app_role)) '
      'WITH CHECK (public.has_role(auth.uid(), ''admin''::app_role))', t, t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Storage: private bucket for lease files (25 MB, PDF / Word / images)
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'lease-documents', 'lease-documents', false, 26214400,
  ARRAY['application/pdf',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'image/jpeg', 'image/png', 'image/heic', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Admin reads lease documents" ON storage.objects;
CREATE POLICY "Admin reads lease documents" ON storage.objects
FOR SELECT TO authenticated
USING (bucket_id = 'lease-documents' AND public.has_role(auth.uid(), 'admin'::app_role));

DROP POLICY IF EXISTS "Admin uploads lease documents" ON storage.objects;
CREATE POLICY "Admin uploads lease documents" ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'lease-documents' AND public.has_role(auth.uid(), 'admin'::app_role));

DROP POLICY IF EXISTS "Admin deletes lease documents" ON storage.objects;
CREATE POLICY "Admin deletes lease documents" ON storage.objects
FOR DELETE TO authenticated
USING (bucket_id = 'lease-documents' AND public.has_role(auth.uid(), 'admin'::app_role));
