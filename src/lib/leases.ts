// Leases page helpers (ClickUp 1dfqjx6yp68). Pure functions, unit-tested in
// src/lib/leases.test.ts.

export type LeaseStatus = "draft" | "out_for_signature" | "signed" | "ended";
export type TenantStatus = "upcoming" | "active" | "former";
export type ChargeType = "extra_hours" | "cleaning" | "damage" | "late_fee" | "other";
export type ChargeStatus = "unbilled" | "invoiced" | "waived";
export type DocType = "agreement" | "exhibit" | "summary" | "insurance" | "other";
export type SignerParty = "tenant" | "venue" | "guarantor";

export interface LeaseTenant {
  id: string;
  legal_name: string;
  dba: string | null;
  entity_number: string | null;
  address: string | null;
  status: TenantStatus;
  notes: string | null;
  /** The lessee may request events ("socials" in the tables) through the request link. */
  allows_socials?: boolean;
}

export interface Lease {
  id: string;
  tenant_id: string;
  title: string;
  status: LeaseStatus;
  term_start: string | null;
  term_end: string | null;
  monthly_rent: number | null;
  rent_due_day: number | null;
  deposit_amount: number | null;
  deposit_held: number;
  schedule: string | null;
  extra_hour_rate: number | null;
  extra_hour_rate_unapproved: number | null;
  included_extra_hours: number | null;
  cleaning_minimum: number | null;
  /** Flat cleaning fee per Friday/Saturday event, added when one is approved. */
  weekend_social_fee?: number | null;
  /** Flat price per approved event; empty = not in the contract, so approving asks for it. */
  event_price?: number | null;
  /** Automatic rent (1dfqjx71hkt): on/off, day it is sent, months with no rent. */
  rent_auto_invoice?: boolean;
  rent_send_day?: number | null;
  rent_waived_months?: string[];
  terms_notes: string | null;
  insurance_required: string | null;
  insurance_received_at: string | null;
  insurance_expires_at: string | null;
}

export interface LeaseSigner {
  id: string;
  lease_id: string;
  name: string;
  role: string | null;
  party: SignerParty;
  email: string | null;
  sign_link: string | null;
  signed_at: string | null;
  notes: string | null;
}

export interface LeaseContact {
  id: string;
  tenant_id: string;
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  receives_invoices: boolean;
  notes: string | null;
}

export interface LeaseDocument {
  id: string;
  tenant_id: string;
  lease_id: string | null;
  file_name: string;
  storage_path: string;
  content_type: string | null;
  size_bytes: number | null;
  doc_type: DocType;
  is_signed: boolean;
  notes: string | null;
  uploaded_at: string;
}

export interface LeaseCharge {
  id: string;
  tenant_id: string;
  lease_id: string | null;
  charge_date: string;
  charge_type: ChargeType;
  description: string;
  quantity: number;
  unit_amount: number;
  amount: number;
  status: ChargeStatus;
  invoice_id: string | null;
  notes: string | null;
  /** Free monthly extra hours (always waived, $0). */
  allowance?: boolean;
  /** The approved event or hours request this charge comes from. */
  social_request_id?: string | null;
  hours_request_id?: string | null;
  /** Free and billed rows of one extra-hours entry share it. */
  session_id?: string | null;
}

export interface LeaseOpenItem {
  id: string;
  tenant_id: string;
  title: string;
  due_date: string | null;
  owner: string | null;
  status: "open" | "done";
  notes: string | null;
  completed_at: string | null;
}

export const LEASE_DOCS_BUCKET = "lease-documents";
export const MAX_LEASE_DOC_BYTES = 25 * 1024 * 1024;
export const ALLOWED_LEASE_DOC_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/jpeg",
  "image/png",
  "image/heic",
  "image/webp",
];

export const LEASE_STATUS_LABEL: Record<LeaseStatus, string> = {
  draft: "Draft, not sent",
  out_for_signature: "Out for signature",
  signed: "Signed",
  ended: "Ended",
};

export const CHARGE_TYPE_LABEL: Record<ChargeType, string> = {
  extra_hours: "Extra hours",
  cleaning: "Deep clean",
  damage: "Damage / repair",
  late_fee: "Late fee",
  other: "Other",
};

export const DOC_TYPE_LABEL: Record<DocType, string> = {
  agreement: "Agreement",
  exhibit: "Exhibit",
  summary: "Summary / notes",
  insurance: "Insurance certificate",
  other: "Other",
};

/** Postgres numeric comes back as a string from PostgREST. */
export function num(value: unknown): number {
  const n = typeof value === "number" ? value : parseFloat(String(value ?? ""));
  return Number.isFinite(n) ? n : 0;
}

export function money(value: unknown): string {
  return num(value).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** "2026-12-01" -> "Dec 1, 2026" without a timezone shift. */
export function formatDay(value: string | null | undefined): string {
  if (!value) return "—";
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return value;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export interface SignatureSummary {
  /** Every tenant-side signer (tenant + guarantor) has signed. */
  complete: boolean;
  signed: number;
  total: number;
  missing: string[];
}

/**
 * A lease counts as signed only when every tenant-side signer has signed and
 * a signed copy is on file (Luis: "unsigned until a signed copy is uploaded").
 * The venue's own signature is shown but does not block it.
 */
export function signatureSummary(signers: LeaseSigner[]): SignatureSummary {
  const required = signers.filter((s) => s.party !== "venue");
  const missing = required.filter((s) => !s.signed_at).map((s) => s.name);
  return {
    complete: required.length > 0 && missing.length === 0,
    signed: required.length - missing.length,
    total: required.length,
    missing,
  };
}

export function hasSignedCopy(lease: Lease, docs: LeaseDocument[]): boolean {
  return docs.some((d) => d.lease_id === lease.id && d.doc_type === "agreement" && d.is_signed);
}

export type SignedState = "signed" | "missing_copy" | "unsigned" | "draft";

export function leaseSignedState(lease: Lease, signers: LeaseSigner[], docs: LeaseDocument[]): SignedState {
  if (lease.status === "draft") return "draft";
  const summary = signatureSummary(signers.filter((s) => s.lease_id === lease.id));
  if (!summary.complete) return "unsigned";
  return hasSignedCopy(lease, docs) ? "signed" : "missing_copy";
}

/** Today in Orlando as YYYY-MM-DD. */
export function orlandoToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** The lease in force today, else the next one to start, else the latest. */
/** Friday or Saturday (YYYY-MM-DD, read as a calendar day): socials then carry the weekend cleaning fee. */
export function isWeekendSocial(day: string): boolean {
  const [y, m, d] = day.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow === 5 || dow === 6;
}

/**
 * Free extra hours already used in the month of `day` (allowance rows only),
 * and how many are left under the lease.
 */
export function allowanceForMonth(
  charges: Pick<LeaseCharge, "charge_date" | "quantity" | "allowance">[],
  included: number | null | undefined,
  day: string,
): { used: number; left: number; included: number } {
  const month = day.slice(0, 7);
  const used = charges
    .filter((c) => c.allowance && c.charge_date.slice(0, 7) === month)
    .reduce((sum, c) => sum + Number(c.quantity), 0);
  const inc = Number(included ?? 0);
  return { used, left: Math.max(inc - used, 0), included: inc };
}

export function currentLease(leases: Lease[], today: string = orlandoToday()): Lease | null {
  if (leases.length === 0) return null;
  const live = leases.filter((l) => l.status !== "ended");
  const inForce = live.find(
    (l) => (!l.term_start || l.term_start <= today) && (!l.term_end || l.term_end >= today)
  );
  if (inForce) return inForce;
  const upcoming = live
    .filter((l) => l.term_start && l.term_start > today)
    .sort((a, b) => (a.term_start! < b.term_start! ? -1 : 1));
  if (upcoming[0]) return upcoming[0];
  return [...leases].sort((a, b) => ((a.term_end ?? "") < (b.term_end ?? "") ? 1 : -1))[0];
}

export interface ParsedCc {
  emails: string[];
  invalid: string[];
}

const EMAIL_RE = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;
export const MAX_CC = 5;

/** "a@x.com, b@y.com; c@z.com" -> clean list without the main recipient. */
export function parseCcInput(raw: string, primary: string): ParsedCc {
  const main = primary.trim().toLowerCase();
  const emails: string[] = [];
  const invalid: string[] = [];
  for (const token of raw.split(/[\s,;]+/)) {
    const email = token.trim().toLowerCase();
    if (!email) continue;
    if (!EMAIL_RE.test(email)) {
      invalid.push(token.trim());
      continue;
    }
    if (email === main || emails.includes(email)) continue;
    emails.push(email);
  }
  return { emails, invalid };
}

export interface InvoiceLike {
  amount: unknown;
  payment_status: string;
  voided_at?: string | null;
  is_recurring?: boolean | null;
  recurring_template_only?: boolean | null;
}

/** Totals for the invoices tab. A template-only recurring parent is not a bill. */
export function invoiceTotals(invoices: InvoiceLike[]) {
  let paid = 0;
  let open = 0;
  for (const inv of invoices) {
    if (inv.payment_status === "void" || inv.voided_at) continue;
    if (inv.is_recurring && inv.recurring_template_only) continue;
    if (inv.payment_status === "paid") paid += num(inv.amount);
    else open += num(inv.amount);
  }
  return { paid: Math.round(paid * 100) / 100, open: Math.round(open * 100) / 100 };
}

export function chargeAmount(quantity: unknown, unit: unknown): number {
  return Math.round(num(quantity) * num(unit) * 100) / 100;
}

/** 1 -> "1st", 5 -> "5th". */
export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}
