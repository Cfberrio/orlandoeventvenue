// Demo data set for the two App Review accounts (OEV Ops, phase 7).
//
// Apple's reviewers need to open the staff side and the office side, but the
// real tables hold customers' names, phones and payments. So the demo accounts
// are real sign-ins with NO access in the database (no user_roles row, no
// staff_members row), and the app answers their data requests from memory.
// Nothing they do reaches the venue's records, emails, Stripe or GHL.
//
// Who is a demo account: app_metadata.app_review ("staff" | "admin") inside the
// access token. Only the service role can set app_metadata, and the token is
// read on every request, so signing in with a real account in the same app
// session goes straight to the live backend.
//
// This file is a small stand-in for PostgREST, RPCs, edge functions and
// storage: enough for the screens the app shows. A request it does not know is
// refused with a readable message; it is never forwarded.

import { orlandoToday } from "@/lib/orlandoDay";
import { buildDemoTables, DEMO_FILE_PREFIX, DEMO_STAFF_ID, type DemoRow, type DemoTables } from "./demoData";

export type DemoRole = "staff" | "admin";

const REFUSED = "Not available in the demo account.";

interface Claims {
  /** Auth user id. Absent in the publishable (anon) key. */
  sub?: string;
  app_metadata?: { app_review?: unknown };
}

function claimsOf(token: string | null | undefined): Claims | null {
  const part = token?.split(".")[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="))) as Claims;
  } catch {
    return null;
  }
}

/** The demo role carried by a bearer token, or null for every real account. */
export function demoRoleFromToken(token: string | null | undefined): DemoRole | null {
  const role = claimsOf(token)?.app_metadata?.app_review;
  return role === "staff" || role === "admin" ? role : null;
}

// ---------------------------------------------------------------------------
// PostgREST subset
// ---------------------------------------------------------------------------

/** Splits on commas that are not inside parentheses or quotes. */
export function splitTop(input: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = "";
  for (const ch of input) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === "(") depth++;
    if (!quoted && ch === ")") depth--;
    if (ch === "," && depth === 0 && !quoted) {
      out.push(current);
      current = "";
    } else current += ch;
  }
  if (current) out.push(current);
  return out.map((s) => s.trim()).filter(Boolean);
}

const unquote = (v: string) => (v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1) : v);

function compare(a: unknown, b: string): number {
  if (typeof a === "number") return a - Number(b);
  return String(a) < b ? -1 : String(a) > b ? 1 : 0;
}

function matches(value: unknown, expr: string): boolean {
  const dot = expr.indexOf(".");
  const op = dot === -1 ? expr : expr.slice(0, dot);
  const raw = dot === -1 ? "" : expr.slice(dot + 1);
  if (op === "not") return !matches(value, raw);
  if (op === "is") return raw === "null" ? value === null || value === undefined : String(value) === raw;
  if (op === "in") return splitTop(raw.replace(/^\(|\)$/g, "")).map(unquote).includes(String(value));
  // SQL: a comparison with NULL is never true.
  if (value === null || value === undefined) return false;
  const arg = unquote(raw);
  switch (op) {
    case "eq": return String(value) === arg;
    case "neq": return String(value) !== arg;
    case "gt": return compare(value, arg) > 0;
    case "gte": return compare(value, arg) >= 0;
    case "lt": return compare(value, arg) < 0;
    case "lte": return compare(value, arg) <= 0;
    case "like":
    case "ilike": {
      const source = arg.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[%*]/g, ".*");
      return new RegExp(`^${source}$`, op === "ilike" ? "i" : "").test(String(value));
    }
    default: return true;
  }
}

/** `or=(a.eq.1,and(b.gte.2,c.is.null))` */
function matchesGroup(row: DemoRow, group: string, any: boolean): boolean {
  const parts = splitTop(group.replace(/^\(|\)$/g, ""));
  const test = (part: string): boolean => {
    const nested = part.match(/^(and|or)(\(.*\))$/);
    if (nested) return matchesGroup(row, nested[2], nested[1] === "or");
    const dot = part.indexOf(".");
    return matches(row[part.slice(0, dot)], part.slice(dot + 1));
  };
  return any ? parts.some(test) : parts.every(test);
}

const CONTROL_PARAMS = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);

function filterRows(rows: DemoRow[], params: URLSearchParams): DemoRow[] {
  const tests: Array<(r: DemoRow) => boolean> = [];
  params.forEach((value, key) => {
    if (CONTROL_PARAMS.has(key) || key.includes(".")) return;
    if (key === "or" || key === "and") tests.push((r) => matchesGroup(r, value, key === "or"));
    else tests.push((r) => matches(r[key], value));
  });
  return rows.filter((r) => tests.every((t) => t(r)));
}

/** Foreign keys the app's embedded selects follow: child column → parent table. */
const PARENT_KEY: Record<string, string[]> = {
  bookings: ["booking_id"],
  staff_members: ["staff_id", "cleaner_id"],
  booking_policies: ["policy_id"],
  inventory_products: ["product_id"],
  inventory_locations: ["location_id"],
};

function embed(tables: DemoTables, row: DemoRow, select: string): DemoRow {
  const out: DemoRow = { ...row };
  for (const part of splitTop(select.replace(/\s+/g, ""))) {
    const m = part.match(/^(?:(\w+):)?(\w+)(?:!\w+)*\((.*)\)$/);
    if (!m) continue;
    const [, alias, table, inner] = m;
    const key = (PARENT_KEY[table] ?? []).find((k) => k in row);
    const source = tables[table] ?? [];
    if (key) {
      const parent = source.find((r) => r.id === row[key]);
      out[alias ?? table] = parent ? embed(tables, parent, inner) : null;
    } else {
      out[alias ?? table] = source.filter((r) => r.booking_id === row.id).map((r) => embed(tables, r, inner));
    }
  }
  return out;
}

function sortRows(rows: DemoRow[], order: string | null): DemoRow[] {
  if (!order) return rows;
  const keys = splitTop(order).map((o) => {
    const [column, ...mods] = o.split(".");
    return { column, dir: mods.includes("desc") ? -1 : 1 };
  });
  return [...rows].sort((a, b) => {
    for (const { column, dir } of keys) {
      const x = a[column];
      const y = b[column];
      if (x === y) continue;
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      return (typeof x === "number" ? x - Number(y) : compare(x, String(y))) * dir;
    }
    return 0;
  });
}

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  const empty = status === 204;
  return new Response(empty ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

const refuse = (message = REFUSED) => json({ code: "DEMO", message, error: message, details: null, hint: null }, 400);

function rowsResponse(rows: DemoRow[], headers: Headers, status = 200): Response {
  if ((headers.get("accept") ?? "").includes("vnd.pgrst.object")) {
    if (rows.length !== 1) {
      return json(
        { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: `Results contain ${rows.length} rows`, hint: null },
        406,
      );
    }
    return json(rows[0], status);
  }
  const range = rows.length ? `0-${rows.length - 1}/${rows.length}` : "*/0";
  return json(rows, status, { "Content-Range": range });
}

const newId = () => globalThis.crypto.randomUUID();

// ---------------------------------------------------------------------------
// Backend
// ---------------------------------------------------------------------------

const PREP_FIELDS = ["tablecloths", "tablecloth_quantity", "tablecloth_color", "setup_breakdown"];
const pick = (row: DemoRow, keys: string[]) => Object.fromEntries(keys.map((k) => [k, row[k] ?? null]));

/** "bucket/path" → local blob URL of a photo picked in a demo session. */
const uploads = new Map<string, string>();
export const demoUploadUrl = (bucket: string, path: string): string | null => uploads.get(`${bucket}/${path}`) ?? null;

const SAMPLE_ID = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" rx="24" fill="#e0f2fe"/><circle cx="150" cy="180" r="62" fill="#7dd3fc"/><rect x="260" y="130" width="300" height="24" rx="6" fill="#7dd3fc"/><rect x="260" y="180" width="220" height="24" rx="6" fill="#bae6fd"/><text x="320" y="340" text-anchor="middle" font-family="sans-serif" font-size="34" fill="#0369a1">SAMPLE ID</text></svg>',
)}`;

/** Signed URL of a demo file: a local photo, or the sample ID the seed rows point to. */
export const demoSignedUrl = (bucket: string, path: string): string | null =>
  demoUploadUrl(bucket, path) ?? (path.startsWith(DEMO_FILE_PREFIX) ? SAMPLE_ID : null);

// Some screens reload the page after an action (cancel a booking). The demo set
// lives in sessionStorage so the change is still there; closing the app resets it.
const SAVED_KEY = "oev-demo-tables";

function loadTables(now: Date): DemoTables {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SAVED_KEY) ?? "null") as { day: string; tables: DemoTables } | null;
    if (saved?.day === orlandoToday(now)) return saved.tables;
  } catch {
    // No or unreadable copy: start from the seed.
  }
  return buildDemoTables(now);
}

export function createDemoBackend(now: () => Date = () => new Date()) {
  const tables = loadTables(now());
  const save = () => {
    try {
      sessionStorage.setItem(SAVED_KEY, JSON.stringify({ day: orlandoToday(now()), tables }));
    } catch {
      // Storage full or unavailable: the demo set just does not survive a reload.
    }
  };
  const table = (name: string) => (tables[name] ??= []);
  const stamp = () => now().toISOString();

  const addonsOf = (bookingId: unknown, status: string) =>
    table("booking_addon_invoices").filter(
      (i) => i.booking_id === bookingId && i.payment_status === status && !i.voided_at,
    );
  const prepChecksOf = (bookingId: unknown) =>
    table("booking_prep_checks")
      .filter((p) => p.booking_id === bookingId)
      .map((p) => ({ item: p.item, done_at: p.done_at, done_by: p.done_by ?? null }));
  const myAssignments = () =>
    table("booking_staff_assignments").filter(
      (a) => a.staff_id === DEMO_STAFF_ID && a.booking_id && a.status !== "cancelled" && a.response_status !== "rejected",
    );

  const staffBookings = (from: unknown, to: unknown) =>
    sortRows(
      myAssignments().flatMap((a) => {
        const b = table("bookings").find((r) => r.id === a.booking_id);
        if (!b || b.lifecycle_status === "cancelled") return [];
        if (from && String(b.event_date) < String(from)) return [];
        if (to && String(b.event_date) > String(to)) return [];
        return [{
          ...b,
          ...pick(a, ["assignment_role", "assignment_type", "response_status", "response_due_at", "customer_contact_due_at", "customer_contacted", "scheduled_date", "scheduled_start_time", "scheduled_end_time"]),
          booking_id: b.id,
          assignment_id: a.id,
          assignment_status: a.status,
          prep: {
            booking: pick(b, PREP_FIELDS),
            paid_addons: addonsOf(b.id, "paid").map((i) => pick(i, PREP_FIELDS)),
            pending_addons: addonsOf(b.id, "pending").map((i) => pick(i, PREP_FIELDS)),
            prep_checks: prepChecksOf(b.id),
          },
        }];
      }),
      "event_date.asc,start_time.asc",
    );

  const staffBookingDetail = (bookingId: unknown) => {
    const b = table("bookings").find((r) => r.id === bookingId);
    const a = myAssignments().find((r) => r.booking_id === bookingId);
    if (!b || !a) return null;
    const team = table("booking_staff_assignments")
      .filter((r) => r.booking_id === bookingId && r.status !== "cancelled" && r.response_status !== "rejected")
      .map((r) => {
        const s = table("staff_members").find((m) => m.id === r.staff_id);
        return { full_name: s?.full_name, staff_role: s?.role, assignment_role: r.assignment_role, is_me: r.staff_id === DEMO_STAFF_ID };
      });
    return {
      booking: b,
      assignment: a,
      team,
      paid_addons: addonsOf(bookingId, "paid"),
      pending_addons: addonsOf(bookingId, "pending"),
      prep_checks: prepChecksOf(bookingId),
      production_survey: null,
      can_review_production: false,
      production_review: null,
    };
  };

  const saveReport = (name: string, key: "booking_id" | "assignment_id", id: unknown, report: DemoRow) => {
    const rows = table(name);
    const existing = rows.find((r) => r[key] === id);
    const next = { ...report, [key]: id, cleaner_id: DEMO_STAFF_ID, status: "completed", completed_at: existing?.completed_at ?? stamp() };
    if (existing) Object.assign(existing, next);
    else rows.push({ id: newId(), created_at: stamp(), updated_at: stamp(), ...next });
    return { report_id: rows.find((r) => r[key] === id)!.id, ticket_id: null, inventory_lines: 0, updated: !!existing };
  };

  const payrollLines = (from: unknown, to: unknown) =>
    table("demo_payroll").filter((r) => String(r.assignment_date) >= String(from) && String(r.assignment_date) <= String(to));

  const respond = (assignmentId: unknown, response: unknown) => {
    const a = table("booking_staff_assignments").find((r) => r.id === assignmentId);
    if (!a) return refuse("Assignment not found.");
    Object.assign(a, { response_status: response, response_at: stamp() });
    refreshLifecycle(a.booking_id);
    return json({ assignment_id: a.id, booking_id: a.booking_id, response_status: response, response_at: a.response_at, changed: true });
  };

  const bookingById = (bookingId: unknown) => table("bookings").find((r) => r.id === bookingId);

  /** Same shape as the database's booking_readiness(). */
  const readiness = (bookingId: unknown) => {
    const b = bookingById(bookingId);
    if (!b) return null;
    const team = table("booking_staff_assignments").filter((a) => a.booking_id === bookingId && a.status !== "cancelled");
    const accepted = team.filter((a) => a.response_status === "accepted").length;
    const pending = team.filter((a) => a.response_status === "pending");
    const unmet = [
      ...(b.lifecycle_status === "pending" ? [{ code: "checklist_incomplete", message: "Confirmation checklist is not complete" }] : []),
      ...(b.no_staff_needed || team.length > 0 ? [] : [{ code: "no_staff", message: "No staff assigned" }]),
      ...(b.no_staff_needed || pending.length === 0
        ? []
        : [{
            code: "staff_pending",
            message: "Waiting for staff to accept",
            staff: pending.map((a) => String(table("staff_members").find((s) => s.id === a.staff_id)?.full_name ?? "Staff")),
          }]),
    ];
    return {
      ready: unmet.length === 0,
      checklist_complete: b.lifecycle_status !== "pending",
      staff_exempt: false,
      staff_total: team.length,
      staff_accepted: accepted,
      staffing_mode: b.no_staff_needed ? "none" : "legacy",
      required_roles: b.required_staff_roles ?? [],
      no_staff_needed: !!b.no_staff_needed,
      lifecycle_status: b.lifecycle_status,
      unmet,
    };
  };

  /** Like the database, confirmed and pre_event_ready follow the readiness rule. */
  const refreshLifecycle = (bookingId: unknown) => {
    const b = bookingById(bookingId);
    if (b && (b.lifecycle_status === "confirmed" || b.lifecycle_status === "pre_event_ready")) {
      const ready = readiness(bookingId)?.ready === true;
      Object.assign(b, { lifecycle_status: ready ? "pre_event_ready" : "confirmed", pre_event_ready: String(ready) });
    }
  };

  const createBlockingBooking = (p: DemoRow) => {
    const ids = (p.dates as string[]).map((date) => {
      const n = table("bookings").length + 1;
      const total = Number(p.total_amount ?? 0);
      const row: DemoRow = {
        ...table("bookings")[0],
        ...{ id: newId(), reservation_number: `OEV-DEMO${String(n).padStart(2, "0")}`, created_at: stamp(), updated_at: stamp() },
        ...pick(p, ["booking_type", "start_time", "end_time", "number_of_guests", "event_type"]),
        ...{ event_date: date, booking_origin: p.kind, source: p.kind, company: null, client_notes: p.notes ?? null },
        ...{ full_name: p.client_name, email: p.client_email, phone: p.client_phone, signer_name: p.client_name },
        ...{ package: "none", package_start_time: null, package_end_time: null, package_cost: 0, optional_services: 0, cleaning_fee: 0 },
        ...{ base_rental: total, total_amount: total, deposit_amount: total, balance_amount: 0, payment_status: "fully_paid" },
        ...{ status: "confirmed", lifecycle_status: "confirmed", pre_event_ready: "false" },
      };
      table("bookings").push(row);
      table("availability_blocks").push({
        id: newId(), booking_id: row.id, source: p.kind, block_type: p.booking_type, start_date: date, end_date: p.end_date ?? date,
        start_time: p.start_time ?? null, end_time: p.end_time ?? null, notes: p.notes ?? null, created_at: stamp(),
      });
      return row.id;
    });
    return { booking_ids: ids, warnings: [] };
  };

  const recordPayment = (args: DemoRow) => {
    const b = bookingById(args.p_booking_id);
    if (!b) return refuse("Booking not found.");
    const paidAt = args.p_paid_at ?? stamp();
    if (args.p_kind !== "balance") b.deposit_paid_at = paidAt;
    if (args.p_kind !== "deposit") b.balance_paid_at = paidAt;
    b.payment_status = b.balance_paid_at ? "fully_paid" : "deposit_paid";
    return json({ ok: true });
  };

  const assignmentById = (assignmentId: unknown) => table("booking_staff_assignments").find((r) => r.id === assignmentId);

  function rpc(name: string, args: DemoRow, role: DemoRole): Response {
    switch (name) {
      case "booking_readiness":
        return json(readiness(args.p_booking_id));
      case "admin_create_blocking_booking":
        return json(createBlockingBooking(args.p as DemoRow));
      case "admin_record_payment":
        return recordPayment(args);
      case "admin_set_booking_staffing": {
        const b = bookingById(args.p_booking_id);
        if (!b) return refuse("Booking not found.");
        Object.assign(b, { no_staff_needed: args.p_no_staff_needed, required_staff_roles: args.p_roles });
        refreshLifecycle(b.id);
        return json({ ready: readiness(b.id)?.ready });
      }
      case "admin_set_assignment_pay": {
        const a = assignmentById(args.p_assignment_id);
        if (!a) return refuse("Assignment not found.");
        Object.assign(a, { pay_override_mode: args.p_mode === "computed" ? null : args.p_mode, pay_hourly_rate: args.p_rate, pay_label: args.p_label });
        return json({ ok: true });
      }
      case "get_public_booked_slots":
        return json(
          table("bookings")
            .filter((b) => ["deposit_paid", "fully_paid", "invoiced"].includes(String(b.payment_status)) && b.status !== "cancelled")
            .filter((b) => !args.p_from || String(b.event_date) >= String(args.p_from))
            .filter((b) => !args.p_to || String(b.event_date) <= String(args.p_to))
            .map(({ event_date, booking_type, start_time, end_time }) => ({ event_date, booking_type, start_time, end_time })),
        );
      case "has_role":
        return json(role === "admin" && args._role === "admin");
      case "is_admin_or_staff":
        return json(role === "admin");
      case "get_staff_bookings":
        return json(staffBookings(args.p_from, args.p_to));
      case "get_staff_booking_detail":
        return json(staffBookingDetail(args.p_booking_id));
      case "staff_respond_to_assignment":
      case "admin_record_staff_response":
        return respond(args.p_assignment_id, args.p_response);
      case "staff_unassign_self":
      case "admin_delete_staff_assignment": {
        tables.booking_staff_assignments = table("booking_staff_assignments").filter((r) => r.id !== args.p_assignment_id);
        return json({ assignment_id: args.p_assignment_id, removed: true });
      }
      case "staff_set_prep_check": {
        const rest = table("booking_prep_checks").filter((p) => !(p.booking_id === args.p_booking_id && p.item === args.p_item));
        const doneAt = args.p_done ? stamp() : null;
        if (args.p_done) rest.push({ id: newId(), booking_id: args.p_booking_id, item: args.p_item, done_at: doneAt, done_by: "Jordan Ellis" });
        tables.booking_prep_checks = rest;
        return json({ item: args.p_item, done: args.p_done, done_at: doneAt });
      }
      case "staff_submit_cleaning_report":
        return json(saveReport("booking_cleaning_reports", "booking_id", args.p_booking_id, args.p_report as DemoRow));
      case "staff_submit_standalone_cleaning_report":
        return json(saveReport("standalone_cleaning_reports", "assignment_id", args.p_assignment_id, args.p_report as DemoRow));
      case "staff_get_standalone_cleaning_report":
        return json(table("standalone_cleaning_reports").find((r) => r.assignment_id === args.p_assignment_id) ?? null);
      case "staff_get_paid_addons":
        return json(addonsOf(args.p_booking_id, "paid"));
      case "get_staff_payroll_line_items":
        return json(payrollLines(args.p_start_date, args.p_end_date));
      case "get_payroll_by_staff": {
        const lines = payrollLines(args.p_start_date, args.p_end_date);
        if (lines.length === 0) return json([]);
        const total = lines.reduce((sum, l) => sum + Number(l.amount), 0);
        return json([{ staff_id: DEMO_STAFF_ID, staff_name: "Jordan Ellis", staff_role: "Custodial", payroll_type: "per_assignment", total_amount: total, assignment_count: lines.length, hours_worked: null, avg_per_assignment: total / lines.length }]);
      }
      case "admin_transition_booking": {
        const b = table("bookings").find((r) => r.id === args.p_booking_id);
        if (!b) return refuse("Booking not found.");
        const from = b.lifecycle_status;
        b.lifecycle_status = args.p_to;
        return json({ ok: true, from, to: args.p_to });
      }
      case "admin_booking_collected": {
        const b = table("bookings").find((r) => r.id === args.p_booking_id);
        return json(b ? Number(b.deposit_paid_at ? b.deposit_amount : 0) + Number(b.balance_paid_at ? b.balance_amount : 0) : 0);
      }
      // Phone tokens and error logs of a demo account are dropped.
      case "register_push_device":
      case "unregister_push_device":
      case "log_client_error":
        return json(null);
      default:
        return refuse();
    }
  }

  function edgeFunction(name: string, body: DemoRow): Response {
    switch (name) {
      // Background work (CRM, calendar, staff emails): nothing to send here.
      case "sync-to-ghl":
      case "sync-ghl-calendar":
      case "send-staff-assignment":
      case "trigger-booking-automation":
      case "send-external-booking-confirmation":
        return json({ ok: true, success: true });
      case "create-balance-payment-link":
      case "schedule-balance-payment": {
        const b = bookingById(body.booking_id);
        if (!b) return refuse("Booking not found.");
        b.balance_payment_url = "https://orlandoeventvenue.org/";
        return json({ ok: true, payment_url: b.balance_payment_url, email_sent_by: "direct", customer_email: b.email });
      }
      case "cancel-booking": {
        const b = bookingById(body.booking_id);
        if (!b) return refuse("Booking not found.");
        Object.assign(b, { status: "cancelled", lifecycle_status: "cancelled", cancelled_at: stamp() });
        table("booking_staff_assignments").filter((a) => a.booking_id === b.id).forEach((a) => (a.status = "cancelled"));
        return json({ ok: true, collected_total: 0, cleanup_warnings: [] });
      }
      case "reschedule-booking": {
        const b = bookingById(body.booking_id);
        if (!b) return refuse("Booking not found.");
        Object.assign(b, pick(body, ["event_date", "start_time", "end_time"]));
        table("booking_staff_assignments").filter((a) => a.booking_id === b.id).forEach((a) => (a.scheduled_date = b.event_date));
        return json({ ok: true, changed: true, warnings: [] });
      }
      case "manage-invoice": {
        const row = table(body.kind === "addon" ? "booking_addon_invoices" : "invoices").find((i) => i.id === body.id);
        if (!row) return json({ ok: false, error: "Invoice not found." });
        if (body.action === "void") row.voided_at = stamp();
        if (body.action === "mark_paid") Object.assign(row, { payment_status: "paid", paid_at: stamp() });
        return json({ ok: true, email_sent: body.action === "resend", state: row.payment_status });
      }
      case "create-invoice":
      case "create-addon-invoice": {
        const row = table(name === "create-invoice" ? "invoices" : "booking_addon_invoices").find((i) => i.id === body.invoice_id);
        if (!row) return refuse("Invoice not found.");
        Object.assign(row, { payment_url: "https://orlandoeventvenue.org/", email_sent_at: stamp(), link_created_at: stamp() });
        return json({ ok: true, success: true, payment_url: row.payment_url, invoice_number: row.invoice_number });
      }
      // 200 with ok:false: functions.invoke hides the body of a non-2xx answer,
      // and the screens show `error` / `message` from this one.
      default:
        return json({ ok: false, success: false, error: REFUSED, message: REFUSED });
    }
  }

  function rest(name: string, method: string, params: URLSearchParams, headers: Headers, body: unknown): Response {
    const rows = table(name);
    const select = params.get("select") ?? "*";
    const returning = (headers.get("prefer") ?? "").includes("return=representation");

    if (method === "GET" || method === "HEAD") {
      let found = sortRows(filterRows(rows, params), params.get("order"));
      const total = found.length;
      const offset = Number(params.get("offset") ?? 0);
      const limit = params.get("limit");
      found = found.slice(offset, limit === null ? undefined : offset + Number(limit));
      if (method === "HEAD") return new Response(null, { status: 200, headers: { "Content-Range": `*/${total}` } });
      return rowsResponse(found.map((r) => embed(tables, r, select)), headers);
    }
    if (method === "POST") {
      const added = (Array.isArray(body) ? body : [body]).map((r) => ({
        id: newId(),
        created_at: stamp(),
        updated_at: stamp(),
        ...(name === "invoices" ? { invoice_number: `INV-DEMO${rows.length + 1}`, payment_status: "pending", discount_amount: 0, cc_emails: [], is_recurring: false, recurring_active: false } : {}),
        ...(r as DemoRow),
      }));
      rows.push(...added);
      return returning ? rowsResponse(added.map((r) => embed(tables, r, select)), headers, 201) : json(null, 201);
    }
    const hit = filterRows(rows, params);
    if (method === "PATCH") hit.forEach((r) => Object.assign(r, body as DemoRow, { updated_at: stamp() }));
    else if (method === "DELETE") tables[name] = rows.filter((r) => !hit.includes(r));
    else return refuse();
    return returning ? rowsResponse(hit.map((r) => embed(tables, r, select)), headers) : json(null, 204);
  }

  async function handle(request: Request, role: DemoRole, userId: string | undefined): Promise<Response> {
    // The signed-in demo staff account is Jordan Ellis: role lookups read
    // staff_members by auth user id.
    if (role === "staff" && userId) table("staff_members").forEach((s) => (s.user_id = s.id === DEMO_STAFF_ID ? userId : null));
    const url = new URL(request.url);
    const path = url.pathname;
    const readBody = async (): Promise<unknown> => {
      const text = await request.text();
      return text ? JSON.parse(text) : {};
    };
    const rpcName = path.match(/\/rest\/v1\/rpc\/(\w+)$/)?.[1];
    if (rpcName) return rpc(rpcName, (await readBody()) as DemoRow, role);
    const tableName = path.match(/\/rest\/v1\/(\w+)$/)?.[1];
    if (tableName) {
      const reads = request.method === "GET" || request.method === "HEAD";
      return rest(tableName, request.method, url.searchParams, request.headers, reads ? null : await readBody());
    }
    const fn = path.match(/\/functions\/v1\/([\w-]+)$/)?.[1];
    if (fn) return edgeFunction(fn, (await readBody().catch(() => ({}))) as DemoRow);
    if (path.includes("/storage/v1/object/list/")) return json([]);
    if (path.includes("/storage/v1/object/") && !path.includes("/object/sign/") && request.method === "POST") {
      const key = decodeURIComponent(path.split("/storage/v1/object/")[1]);
      const type = request.headers.get("content-type") ?? "";
      const file = type.includes("multipart/form-data")
        ? [...(await request.formData()).values()].find((v): v is File => typeof v !== "string")
        : await request.blob();
      // Stays on the phone; demoUploadUrl() lets the screen show it.
      if (file) uploads.set(key, URL.createObjectURL(file));
      return json({ Id: newId(), Key: key });
    }
    return refuse();
  }

  return async (request: Request, role: DemoRole, userId?: string): Promise<Response> => {
    const response = await handle(request, role, userId);
    if (request.method !== "GET" && request.method !== "HEAD") save();
    return response;
  };
}

/**
 * `global.fetch` for the app's Supabase client. Auth always goes to the real
 * server (the demo accounts are real sign-ins). Everything else goes to the
 * real server too, unless the request carries a demo account's token.
 *
 * After a demo session, a request WITHOUT any user token (the session expired
 * and could not refresh) is refused: anonymous reads of live bookings are still
 * allowed by the database. Only the sign-in code request passes. The next real
 * account's token lifts this.
 */
export function createDemoAwareFetch(realFetch: typeof fetch = (input, init) => fetch(input, init)): typeof fetch {
  let backend: ReturnType<typeof createDemoBackend> | undefined;
  let lastWasDemo = false;
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const path = new URL(url).pathname;
    if (path.startsWith("/auth/v1/")) return realFetch(input, init);
    const token = headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    const userId = claimsOf(token)?.sub;
    const role = demoRoleFromToken(token);
    if (!role) {
      if (userId) lastWasDemo = false;
      else if (lastWasDemo && path !== "/functions/v1/staff-login-code") return refuse("Please sign in again.");
      return realFetch(input, init);
    }
    lastWasDemo = true;
    backend ??= createDemoBackend();
    return backend(new Request(input, { ...init, headers }), role, userId);
  };
}
