// Automatic rent and request charges on the Leases page (ClickUp 1dfqjx71hkt).
// The database decides amounts and dates (lease_rent_status,
// preview_lease_request_charge, approve_lease_request); this file calls it and
// words the answers.
import { supabase } from "@/integrations/supabase/client";
import { manageInvoice } from "@/lib/manageInvoice";
import { formatDay, money, num, type Lease } from "@/lib/leases";
import { addDays, addMonths } from "@/lib/lesseeCalendar";

// The generated types do not know these functions and tables yet.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

// ------------------------------------------------------------------- rent
export interface NextRent {
  lease_id: string;
  rent_month: string;
  due_date: string;
  send_at: string;
  amount: number;
}

export interface RentStatus {
  billed_through: string | null;
  invoice: {
    id: string;
    number: string;
    active: boolean;
    next_send_at: string | null;
    to: string;
    cc: string[] | null;
    mode: string | null;
    last_error: string | null;
  } | null;
  leases: Record<string, NextRent | null>;
}

export const getRentStatus = (tenantId: string) => rpc<RentStatus | null>("lease_rent_status", { p_tenant: tenantId });
export const setRentAuto = (leaseId: string, on: boolean) => rpc<void>("set_lease_rent_auto", { p_lease: leaseId, p_on: on });

const sendDay = (iso: string) => formatDay(new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/New_York" }));
export const monthLabel = (month: string) =>
  new Date(`${month.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/** What this lease's automatic rent does next, in one sentence. */
export function rentSentence(lease: Lease, status: RentStatus): { text: string; warn: boolean } {
  const next = status.leases[lease.id];
  if (!num(lease.monthly_rent) || !lease.rent_due_day) return { text: "Set the monthly rent and the due day with Edit first.", warn: true };
  if (!next) return { text: "No rent left to bill in this lease.", warn: false };
  const what = `${money(next.amount)} for ${monthLabel(next.rent_month)} rent, due ${formatDay(next.due_date)}`;
  if (!lease.rent_auto_invoice) return { text: `Off. If you turn it on, the first invoice is ${what}, sent ${sendDay(next.send_at)}.`, warn: false };
  if (lease.status === "draft") {
    return { text: `Waiting: this lease is a draft. Once it is marked signed, the first invoice is ${what}, sent ${sendDay(next.send_at)}.`, warn: true };
  }
  if (lease.status === "ended") return { text: "This lease is marked ended, so nothing is sent.", warn: true };
  if (status.invoice && !status.invoice.active && status.invoice.next_send_at) {
    return { text: "Stopped by hand on the Invoices page. Turn the switch off and on to start it again.", warn: true };
  }
  const live = status.invoice?.active && status.invoice.next_send_at &&
    new Date(status.invoice.next_send_at).getTime() === new Date(next.send_at).getTime();
  return { text: `${live ? "Next invoice" : "First invoice of this lease"}: ${sendDay(next.send_at)}, ${what}.`, warn: false };
}

/** Months a rent can be waived for: the lease term, from this month on. */
export function waivableMonths(lease: Lease, today: string): string[] {
  const from = lease.term_start && lease.term_start > today ? lease.term_start : today;
  const waived = new Set((lease.rent_waived_months ?? []).map((m) => m.slice(0, 7)));
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number);
  for (let i = 0; i < 36; i++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    if (lease.term_end && key > lease.term_end.slice(0, 7)) break;
    if (!waived.has(key)) out.push(`${key}-01`);
    m += 1;
    if (m > 12) [y, m] = [y + 1, 1];
  }
  return out;
}

/**
 * The send date a change to the lease would give the next rent, when that date
 * already passed: the invoice then goes out at the next run. null = no surprise.
 */
export function sendsRightAway(lease: Lease, status: RentStatus, change: Partial<Lease>, today: string): string | null {
  const l = { ...lease, ...change };
  if (!l.rent_auto_invoice || !status.invoice?.active || !["signed", "out_for_signature"].includes(l.status)) return null;
  const dueDay = num(l.rent_due_day);
  const sendDayOfMonth = num(l.rent_send_day) || dueDay;
  if (!dueDay || !num(l.monthly_rent)) return null;
  const waived = new Set((l.rent_waived_months ?? []).map((m) => m.slice(0, 7)));
  let month = status.billed_through ? addMonths(`${status.billed_through.slice(0, 7)}-01`, 1) : `${today.slice(0, 7)}-01`;
  for (let i = 0; i < 60; i++, month = addMonths(month, 1)) {
    const due = addDays(month, dueDay - 1);
    if (l.term_end && due > l.term_end) return null;
    if ((l.term_start && due < l.term_start) || waived.has(month.slice(0, 7))) continue;
    const send = addDays(sendDayOfMonth <= dueDay ? month : addMonths(month, -1), sendDayOfMonth - 1);
    const before = status.leases[lease.id]?.send_at;
    const unchanged = before && new Date(before).toLocaleDateString("en-CA", { timeZone: "America/New_York" }) === send;
    return send < today && !unchanged ? send : null;
  }
  return null;
}

/** Asks before a change that emails a rent invoice at the next run. */
export function confirmRentChange(lease: Lease, status: RentStatus, change: Partial<Lease>, today: string): boolean {
  const send = sendsRightAway(lease, status, change, today);
  return !send || window.confirm(
    `With this change the send date is ${formatDay(send)}, which already passed, so the rent invoice is emailed to them at the next run (3 PM). Save it anyway?`,
  );
}

// -------------------------------------------------------- request charges
export type ChargeKind = "event" | "hours";

export interface ChargePlan {
  lease_id: string | null;
  lease_title: string | null;
  lease_status: string | null;
  hours_default: number;
  hours: number;
  free_hours: number;
  billed_hours: number;
  rate: number | null;
  included_hours: number;
  price_missing: boolean;
  needs_price: boolean;
  lines: { charge_type: string; description: string; quantity: number; unit_amount: number; allowance: boolean }[];
  total: number;
  to: string | null;
  cc: string[];
}

export interface ChargeInput {
  hours: number | null;
  amount: number | null;
  noCharge: boolean;
}

export const previewCharge = (kind: ChargeKind, id: string, i: ChargeInput) =>
  rpc<ChargePlan>("preview_lease_request_charge", {
    p_kind: kind, p_id: id, p_hours: i.hours, p_amount: i.amount, p_no_charge: i.noCharge,
  });

export const approveRequest = (kind: ChargeKind, id: string, note: string | null, i: ChargeInput, total: number) =>
  rpc<{ invoice_id: string | null; invoice_number: string | null; total: number }>("approve_lease_request", {
    p_kind: kind, p_id: id, p_note: note, p_hours: i.hours, p_amount: i.amount, p_no_charge: i.noCharge, p_expected_total: total,
  });

/** Emails an invoice that already exists. false = it did not go out. */
export async function sendInvoice(id: string): Promise<boolean> {
  const { data: inv, error } = await db.from("invoices").select("customer_email, customer_name").eq("id", id).single();
  if (error || !inv) return false;
  const { data, error: fnError } = await supabase.functions.invoke("create-invoice", {
    body: { invoice_id: id, customer_email: inv.customer_email, customer_name: inv.customer_name ?? undefined },
  });
  return !fnError && !!data?.success && data.email_sent !== false;
}

/** Toast after an approval: what went out and what did not. */
export function approvedMessage(
  decisionSent: boolean,
  invoice: { number: string; total: number } | null,
  invoiceSent: boolean,
): { title: string; description: string; variant: "default" | "destructive" } {
  const bill = invoice ? `${invoice.number} for ${money(invoice.total)}` : null;
  const parts = [
    decisionSent ? "The lessee got the approval email." : "The approval email did not go out: use Resend email on the request.",
    ...(bill ? [invoiceSent ? `${bill} sent.` : `${bill} is saved but its email did not go out: use Send invoice on the request.`] : []),
    "Next: the by-hand calendars shown on the request.",
  ];
  return { title: "Approved", description: parts.join(" "), variant: decisionSent && invoiceSent ? "default" : "destructive" };
}

export const requestColumn = (kind: ChargeKind) => (kind === "event" ? "social_request_id" : "hours_request_id");

/**
 * After an approved request is cancelled: void its unpaid invoice. Returns
 * sentences for the office about anything left to do by hand.
 */
export async function voidRequestInvoices(kind: ChargeKind, id: string): Promise<string[]> {
  const problems: string[] = [];
  const { data: charges, error } = await db
    .from("lease_charges").select("invoice_id").eq(requestColumn(kind), id).eq("status", "invoiced");
  if (error) return ["Its charge could not be checked. Look at the Extra charges tab."];
  const ids = [...new Set((charges ?? []).map((c: { invoice_id: string }) => c.invoice_id))] as string[];
  for (const invoiceId of ids) {
    const [{ data: inv }, { data: onIt }] = await Promise.all([
      db.from("invoices").select("invoice_number, payment_status").eq("id", invoiceId).single(),
      db.from("lease_charges").select(requestColumn(kind)).eq("invoice_id", invoiceId),
    ]);
    const name = inv?.invoice_number ?? "Its invoice";
    if (!inv || !onIt) problems.push("Its invoice could not be checked. Look at the Invoices tab.");
    else if (inv.payment_status === "paid") problems.push(`${name} is already paid: refund it or keep it as credit.`);
    else if (inv.payment_status === "processing") problems.push(`${name} has a bank payment on its way: decide the refund when it clears.`);
    else if (onIt.some((c: Record<string, string | null>) => c[requestColumn(kind)] !== id)) {
      problems.push(`${name} also bills other charges, so it was left open. Void it and send a new one.`);
    } else {
      const r = await manageInvoice(supabase, {
        action: "void", kind: "invoice", id: invoiceId, reason: "The request it billed was cancelled",
      });
      if (!r.ok) problems.push(`${name} is still open (${r.error ?? "void failed"}). Void it on the Invoices page.`);
    }
  }
  return problems;
}
