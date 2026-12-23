// OEV Lessee Dashboard (ClickUp 1dfqjx71c82, Luis 2026-12-22).
// Pure: no Deno or network imports, so the tests run it directly. Every rule
// about who sees what and when a request may happen lives in the database
// (public.lease_portal*, public.lease_request); this file checks shapes and
// builds the emails.
import {
  BRAND,
  CONTACT,
  P,
  displayTitleDuo,
  emailShell,
  escapeHtml,
  gap,
  heroModule,
  primaryButton,
  textModule,
  ticket,
} from "./email-layout.ts";
import { KIND_LABEL, hoursWhen, longDate, timeLabel, type RequestKind } from "./lease-request.ts";

export const LESSEE_CODE_LENGTH = 6;
export const LESSEE_CODE_TTL_MINUTES = 15;

const SESSION = /^[A-Za-z0-9_-]{43,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const KINDS: RequestKind[] = ["social", "closed", "change", "extra"];

export type PortalAction = "dashboard" | "calendar" | "check" | "submit" | "withdraw" | "ask_cancel" | "logout";
export type PortalBody =
  | { action: "send_code"; email: string }
  | { action: "verify_code"; email: string; code: string }
  | { action: PortalAction; session: string; input: Record<string, unknown> };

const realDay = (d: string): boolean => {
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
};

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

export function normalizeLesseeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const e = raw.trim().toLowerCase();
  return e.length <= 254 && EMAIL.test(e) ? e : null;
}

/** null = not a request this endpoint answers (400). */
export function parsePortalBody(body: unknown): PortalBody | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;

  if (b.action === "send_code") {
    const email = normalizeLesseeEmail(b.email);
    return email ? { action: "send_code", email } : null;
  }
  if (b.action === "verify_code") {
    const email = normalizeLesseeEmail(b.email);
    const code = typeof b.code === "string" ? b.code.replace(/\s/g, "") : "";
    if (!email || !new RegExp(`^\\d{${LESSEE_CODE_LENGTH}}$`).test(code)) return null;
    return { action: "verify_code", email, code };
  }

  const action = b.action as PortalAction;
  if (!["dashboard", "calendar", "check", "submit", "withdraw", "ask_cancel", "logout"].includes(action)) return null;
  if (typeof b.session !== "string" || !SESSION.test(b.session)) return null;

  if (action === "dashboard" || action === "logout") return { action, session: b.session, input: {} };

  if (action === "calendar") {
    const day = (v: unknown): v is string => typeof v === "string" && DATE.test(v) && realDay(v);
    if (!day(b.from) || !day(b.to) || b.to < b.from) return null;
    return { action, session: b.session, input: { from: b.from, to: b.to } };
  }

  if (action === "withdraw" || action === "ask_cancel") {
    if (typeof b.id !== "string" || !UUID.test(b.id)) return null;
    return { action, session: b.session, input: { id: b.id.toLowerCase(), note: text(b.note, 500) } };
  }

  // check / submit: same fields as the request link, plus `replaces`.
  const kind = KINDS.includes(b.kind as RequestKind) ? (b.kind as RequestKind) : null;
  const date = typeof b.date === "string" && DATE.test(b.date) && realDay(b.date) ? b.date : null;
  if (!kind || !date) return null;
  let endDate: string | null = null;
  if (b.end_date !== undefined && b.end_date !== null && b.end_date !== "") {
    if (typeof b.end_date !== "string" || !DATE.test(b.end_date) || !realDay(b.end_date)) return null;
    endDate = b.end_date;
  }
  const start = typeof b.start === "string" && TIME.test(b.start) ? b.start : null;
  const end = typeof b.end === "string" && TIME.test(b.end) ? b.end : null;
  if (kind !== "closed" && (!start || !end)) return null;
  let guests: number | null = null;
  if (b.guests !== undefined && b.guests !== null && b.guests !== "") {
    const n = Number(b.guests);
    if (!Number.isInteger(n) || n < 1 || n > 500) return null;
    guests = n;
  }
  let replaces: string | null = null;
  if (b.replaces !== undefined && b.replaces !== null && b.replaces !== "") {
    if (typeof b.replaces !== "string" || !UUID.test(b.replaces)) return null;
    replaces = b.replaces.toLowerCase();
  }

  return {
    action,
    session: b.session,
    input: {
      kind,
      date,
      end_date: kind === "closed" ? endDate : null,
      start: kind === "closed" ? null : start,
      end: kind === "closed" ? null : end,
      event_name: kind === "social" ? text(b.event_name, 120) : null,
      guests: kind === "social" ? guests : null,
      contact_name: text(b.contact_name, 120),
      contact_phone: text(b.contact_phone, 40),
      notes: text(b.notes, 1000),
      replaces,
    },
  };
}

/** Uniform 6-digit code from the platform CSPRNG (no modulo bias). */
export function newLesseeCode(random: (buf: Uint32Array) => Uint32Array = (b) => crypto.getRandomValues(b)): string {
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  const buf = new Uint32Array(1);
  for (;;) {
    const n = random(buf)[0];
    if (n < limit) return String(n % 1_000_000).padStart(LESSEE_CODE_LENGTH, "0");
  }
}

/** 32 random bytes, base64url: the session token the browser keeps. */
export function newSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

export const lesseeDashboardUrl = (siteUrl: string = CONTACT.siteUrl) => `${siteUrl.replace(/\/+$/, "")}/lessee`;

// ------------------------------------------------------------- code email
export interface LesseeCodeEmailInput {
  name: string | null;
  tenantName: string;
  code: string;
}

export function buildLesseeCodeEmail(i: LesseeCodeEmailInput): { subject: string; html: string; text: string } {
  const first = (i.name ?? "").trim().split(/\s+/)[0] || null;
  const code = escapeHtml(i.code);
  const ttl = LESSEE_CODE_TTL_MINUTES;
  const url = lesseeDashboardUrl();
  const body = [
    heroModule({
      eyebrow: "OEV Lessee Dashboard",
      display: displayTitleDuo("Your login", "code."),
      badge: ticket("One-time code / Código", code, `Expires in ${ttl} minutes / Vence en ${ttl} minutos`),
      lede: `Enter this code on the OEV Lessee Dashboard for <strong style="color:${BRAND.ink};">${escapeHtml(i.tenantName)}</strong>. Escriba este código en el panel de arrendatarios de OEV.`,
      cta: primaryButton("Open the dashboard", url),
    }),
    gap(),
    textModule(
      `<p style="${P}margin-top:0;"><strong style="color:${BRAND.ink};">Didn't try to sign in?</strong> Ignore this email. Nobody can open your dashboard without this code.</p>` +
        `<p style="${P}"><strong style="color:${BRAND.ink};">¿No intentó entrar?</strong> Ignore este correo. Nadie puede abrir su panel sin este código.</p>` +
        `<p style="${P}">Asking for a new code cancels this one. / Pedir un código nuevo cancela este.</p>`,
    ),
    gap(),
  ].join("");

  const html = emailShell({
    title: "Your OEV Lessee Dashboard code",
    preview: `Your code: ${code}. It expires in ${ttl} minutes.`,
    greeting: first ? `Hi ${escapeHtml(first)}, here is your login code` : "Here is your login code",
    body,
    ephemeral: true,
    footerNote: "You are receiving this because someone asked to sign in to the OEV Lessee Dashboard with this email.",
  });
  const text = [
    first ? `Hi ${first},` : "Hi,",
    "",
    `Your OEV Lessee Dashboard code for ${i.tenantName} is: ${i.code}`,
    `It expires in ${ttl} minutes. Asking for a new code cancels this one.`,
    `Dashboard: ${url}`,
    "",
    `Su código para el panel de arrendatarios de OEV es: ${i.code}`,
    `Vence en ${ttl} minutos.`,
    "",
    "Didn't try to sign in? Ignore this email. / ¿No intentó entrar? Ignore este correo.",
    "",
    `${CONTACT.name} · ${CONTACT.phone}`,
  ].join("\n");
  return { subject: `${i.code} is your OEV Lessee Dashboard code`, html, text };
}

// ----------------------------------------------- withdraw / cancel to venue
export interface PortalRequestRow {
  kind: RequestKind;
  date: string;
  end_date: string | null;
  start: string | null;
  end: string | null;
  ends_next_day: boolean;
  event_name?: string | null;
}

/** "Thursday, December 24, 2026, 7:00 PM to 11:00 PM" for any kind. */
export function portalWhen(r: PortalRequestRow): string {
  if (r.kind === "social") {
    return `${longDate(r.date)}, ${timeLabel(r.start ?? "")} to ${timeLabel(r.end ?? "")}${r.ends_next_day ? " (next day)" : ""}`;
  }
  return hoursWhen({
    kind: r.kind,
    start_date: r.date,
    end_date: r.end_date ?? r.date,
    start_time: r.start,
    end_time: r.end,
    ends_next_day: r.ends_next_day,
    reason: null,
  });
}

export interface VenueChangeDetails {
  action: "withdrawn" | "cancel_requested";
  tenantName: string;
  contactName: string;
  adminUrl: string;
  request: PortalRequestRow;
  note: string | null;
}

export function buildVenueChangeEmail(d: VenueChangeDetails): { subject: string; text: string; html: string } {
  const kind = KIND_LABEL[d.request.kind].en;
  const when = portalWhen(d.request) + (d.request.event_name ? ` (${d.request.event_name})` : "");
  const headline = d.action === "withdrawn"
    ? "A lessee withdrew a request that was waiting for approval. Nothing to do; it was never on the calendar."
    : "A lessee asks to cancel an approved request. Nothing changed yet: cancel it on the Leases page if you agree, then update Peerspace and Google Calendar.";
  const rows: [string, string][] = [
    ["Lessee", d.tenantName],
    ["Request", kind],
    ["When", when],
    ["Sent by", `${d.contactName} (OEV Lessee Dashboard)`],
    ...(d.note ? [["Their note", d.note] as [string, string]] : []),
  ];
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#111">
<p><strong>${escapeHtml(headline)}</strong></p>
<table cellpadding="6" style="border-collapse:collapse">${rows
    .map(([k, v]) => `<tr><td style="color:#555;vertical-align:top">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`)
    .join("")}</table>
<p><a href="${escapeHtml(d.adminUrl)}">Open the Leases page (Requests tab)</a></p></div>`;
  const subject = `${d.action === "withdrawn" ? "Withdrawn" : "Asks to cancel"}: ${d.tenantName}, ${kind}, ${longDate(d.request.date)}`;
  const text = [headline, `${d.tenantName}: ${kind}, ${when}.`, ...(d.note ? [`Note: ${d.note}`] : []), d.adminUrl].join("\n");
  return { subject, text, html };
}
