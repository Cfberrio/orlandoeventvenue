// Lessee request link (ClickUp 1dfqjx70y2r holiday / special hours and
// 1dfqjx70rt4 "one link for every lease", Luis 2026-12-18).
// Pure: no Deno or network imports, so the tests run it directly. Every rule
// about WHEN something may happen lives in the database (public.lease_request);
// this file checks shapes and builds the emails.
import {
  displayTitle,
  emailShell,
  escapeHtml,
  gap,
  heroModule,
  para,
  referenceModule,
  signature,
  textModule,
} from "./email-layout.ts";

export type RequestAction = "info" | "check" | "submit";
export type RequestKind = "social" | "closed" | "change" | "extra";
export type HoursKind = Exclude<RequestKind, "social">;
export type HoursDecision = "approved" | "declined" | "cancelled";

export interface RequestInput {
  token: string;
  action: RequestAction;
  tenantId: string | null;
  input: {
    kind: RequestKind | null;
    date: string | null;
    end_date: string | null;
    start: string | null;
    end: string | null;
    event_name: string | null;
    guests: number | null;
    contact_name: string | null;
    contact_phone: string | null;
    notes: string | null;
  };
}

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const KINDS: RequestKind[] = ["social", "closed", "change", "extra"];

/** "2027-02-31" is not a day. */
const realDay = (d: string): boolean => {
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
};

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

const day = (v: unknown): string | null => (typeof v === "string" && DATE.test(v) && realDay(v) ? v : null);
const time = (v: unknown): string | null => (typeof v === "string" && TIME.test(v) ? v : null);

/** null = the body is not a request this endpoint answers. */
export function parseRequestInput(body: unknown): RequestInput | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const action = b.action;
  if (action !== "info" && action !== "check" && action !== "submit") return null;
  if (typeof b.token !== "string" || !TOKEN.test(b.token)) return null;

  let tenantId: string | null = null;
  if (b.tenant_id !== undefined && b.tenant_id !== null && b.tenant_id !== "") {
    if (typeof b.tenant_id !== "string" || !UUID.test(b.tenant_id)) return null;
    tenantId = b.tenant_id.toLowerCase();
  }

  const kind = KINDS.includes(b.kind as RequestKind) ? (b.kind as RequestKind) : null;
  const date = day(b.date);
  const endDate = day(b.end_date);
  const start = time(b.start);
  const end = time(b.end);

  if (action !== "info") {
    if (!kind || !date) return null;
    if (kind !== "closed" && (!start || !end)) return null;
    if (b.end_date !== undefined && b.end_date !== null && b.end_date !== "" && !endDate) return null;
  }

  let guests: number | null = null;
  if (b.guests !== undefined && b.guests !== null && b.guests !== "") {
    const n = Number(b.guests);
    if (!Number.isInteger(n) || n < 1 || n > 500) return null;
    guests = n;
  }

  return {
    token: b.token,
    action,
    tenantId,
    input: {
      kind,
      date,
      end_date: kind === "closed" ? endDate : null,
      start: kind === "closed" ? null : start,
      end: kind === "closed" ? null : end,
      event_name: text(b.event_name, 120),
      guests,
      contact_name: text(b.contact_name, 120),
      contact_phone: text(b.contact_phone, 40),
      notes: text(b.notes, 1000),
    },
  };
}

/** Hex SHA-256 of the link token: the database stores only this. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

// ------------------------------------------------------------------ formatting
export type Lang = "en" | "es";

/** "19:30" -> "7:30 PM"; 23:59 reads as midnight. */
export function timeLabel(hhmm: string, lang: Lang = "en"): string {
  const [h, m] = hhmm.slice(0, 5).split(":").map(Number);
  if (h === 23 && m === 59) return lang === "es" ? "medianoche" : "midnight";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

export function longDate(ymd: string, lang: Lang = "en"): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(lang === "es" ? "es-US" : "en-US", {
    weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

export interface HoursRow {
  kind: HoursKind;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  ends_next_day: boolean;
  reason: string | null;
  decision_note?: string | null;
}

/** "Thursday, December 24, 2026" / "... to Sunday, January 3, 2027" / with hours. */
export function hoursWhen(r: HoursRow, lang: Lang = "en"): string {
  if (r.kind === "closed") {
    if (r.end_date === r.start_date) return longDate(r.start_date, lang);
    return `${longDate(r.start_date, lang)} ${lang === "es" ? "al" : "to"} ${longDate(r.end_date, lang)}`;
  }
  const end = timeLabel(r.end_time ?? "", lang) +
    (r.ends_next_day ? (lang === "es" ? " (día siguiente)" : " (next day)") : "");
  return `${longDate(r.start_date, lang)}, ${timeLabel(r.start_time ?? "", lang)} ${lang === "es" ? "a" : "to"} ${end}`;
}

export const KIND_LABEL: Record<RequestKind, Record<Lang, string>> = {
  social: { en: "Event", es: "Evento" },
  closed: { en: "Closed / not using the venue", es: "Cerrado / no usarán el local" },
  change: { en: "Different hours", es: "Horario distinto" },
  extra: { en: "Extra hours", es: "Horas extra" },
};

/** "Delia", "Delia and Raúl", "Delia, Raúl and Ana" from full names. */
export function greetingNames(names: string[], lang: Lang = "en"): string {
  const first = [...new Set(names.map((n) => n.trim().split(/\s+/)[0]).filter(Boolean))];
  if (first.length === 0) return lang === "es" ? "equipo" : "there";
  if (first.length === 1) return first[0];
  return `${first.slice(0, -1).join(", ")} ${lang === "es" ? "y" : "and"} ${first[first.length - 1]}`;
}

// ------------------------------------------------------- email to the venue
export interface VenueRequestDetails {
  tenantName: string;
  adminUrl: string;
  kind: RequestKind;
  date: string;
  endDate: string | null;
  start: string | null;
  end: string | null;
  shortNotice: boolean;
  regularHours: Array<{ date: string; start: string; end: string; all_day?: boolean }>;
  eventName: string | null;
  guests: number | null;
  contactName: string;
  contactPhone: string | null;
  notes: string | null;
  /** Where it came from when not the request link, e.g. "OEV Lessee Dashboard". */
  source?: string;
  /** The lessee changed a pending request: this one replaces it (the old one is withdrawn). */
  replacesPending?: boolean;
}

export function buildVenueRequestEmail(d: VenueRequestDetails): { subject: string; text: string; html: string } {
  const kindLabel = KIND_LABEL[d.kind].en;
  const when = d.kind === "social"
    ? `${longDate(d.date)}, ${timeLabel(d.start ?? "")} to ${timeLabel(d.end ?? "")}${(d.end ?? "") <= (d.start ?? "") ? " (next day)" : ""}`
    : hoursWhen({
        kind: d.kind,
        start_date: d.date,
        end_date: d.endDate ?? d.date,
        start_time: d.start,
        end_time: d.end,
        ends_next_day: d.kind !== "closed" && (d.end ?? "") <= (d.start ?? ""),
        reason: null,
      });
  const regular = d.regularHours.length
    ? d.regularHours
        .map((h) => `${longDate(h.date)}: ${h.all_day ? "all day" : `${timeLabel(h.start)} to ${timeLabel(h.end)}`}`)
        .join("; ")
    : "None";
  const notice = d.kind === "social" ? "14 days" : "30 days";
  const effect: Record<RequestKind, string> = {
    social: "Approve puts it on the calendar and sends the invoice if the contract has a charge.",
    closed: "Approve frees their regular hours on those days so the website can sell them.",
    change: "Approve replaces their regular hours that day with the new hours.",
    extra: "Approve blocks the extra hours and sends the invoice if the contract has a charge. Their regular hours stay.",
  };

  const rows: [string, string][] = [
    ["Lessee", d.tenantName],
    ["Request", kindLabel],
    ["When", when],
    ...(d.kind !== "social" ? [["Their regular hours then", regular] as [string, string]] : []),
    ...(d.eventName ? [["Event", d.eventName] as [string, string]] : []),
    ...(d.guests ? [["Expected guests", String(d.guests)] as [string, string]] : []),
    ["Sent by", d.contactName + (d.contactPhone ? ` (${d.contactPhone})` : "") + (d.source ? `, ${d.source}` : "")],
    ["Notes", d.notes ?? "None"],
  ];
  const flag = d.shortNotice
    ? `<p style="color:#b42318"><strong>SHORT NOTICE: less than ${notice} ahead. Your call to approve or decline.</strong></p>`
    : "";
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#111">
<p><strong>${d.replacesPending ? "A lessee changed a pending request. The old one is withdrawn; this one waits for you." : "New lessee request."} Nothing changed on the calendar yet.</strong></p>${flag}
<table cellpadding="6" style="border-collapse:collapse">${rows
    .map(([k, v]) => `<tr><td style="color:#555;vertical-align:top">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`)
    .join("")}</table>
<p>${escapeHtml(effect[d.kind])}</p>
<p><a href="${escapeHtml(d.adminUrl)}">Approve or decline on the Leases page (Requests tab)</a></p>
<p style="color:#555">When you approve or decline, the lessee gets an email automatically.</p></div>`;

  const subject = `${d.shortNotice ? "[Short notice] " : ""}${d.replacesPending ? "Changed: " : ""}${kindLabel}: ${d.tenantName}, ${longDate(d.date)}`;
  const text = [
    `New lessee request from ${d.tenantName}: ${kindLabel}, ${when}.`,
    ...(d.shortNotice ? [`SHORT NOTICE: less than ${notice} ahead.`] : []),
    `Approve or decline: ${d.adminUrl}`,
  ].join("\n");
  return { subject, text, html };
}

// --------------------------------------------- decision email to the lessee
const DECISION_COPY: Record<HoursDecision, Record<HoursKind, Record<Lang, string>>> = {
  approved: {
    closed: {
      en: "Approved. You won't use the venue on these dates. We took those hours off your schedule, so we may rent them to someone else.",
      es: "Aprobado. No usarán el local en estas fechas. Quitamos esas horas de su horario, así que podemos alquilarlas a otra persona.",
    },
    change: {
      en: "Approved. Your hours for that day are the ones below. Your usual hours that day are released. If there is a charge, the invoice comes in a separate email.",
      es: "Aprobado. Su horario de ese día es el de abajo. El horario de siempre de ese día queda libre. Si hay un cobro, la factura llega en otro correo.",
    },
    extra: {
      en: "Approved. These extra hours are yours and on the venue calendar. If there is a charge, the invoice comes in a separate email.",
      es: "Aprobado. Estas horas extra son suyas y ya están en el calendario del local. Si hay un cobro, la factura llega en otro correo.",
    },
  },
  declined: {
    closed: {
      en: "We can't approve this request. Your hours stay as usual.",
      es: "No podemos aprobar esta solicitud. Su horario queda igual que siempre.",
    },
    change: {
      en: "We can't approve this request. Your hours that day stay as usual.",
      es: "No podemos aprobar esta solicitud. Su horario de ese día queda igual que siempre.",
    },
    extra: {
      en: "We can't approve these extra hours, so nothing was added to the calendar.",
      es: "No podemos aprobar estas horas extra, así que no se agregó nada al calendario.",
    },
  },
  cancelled: {
    closed: {
      en: "This change was cancelled. Your usual hours on these dates are back on the calendar.",
      es: "Este cambio se canceló. Su horario de siempre en estas fechas volvió al calendario.",
    },
    change: {
      en: "This change was cancelled. Your usual hours that day are back on the calendar.",
      es: "Este cambio se canceló. Su horario de siempre de ese día volvió al calendario.",
    },
    extra: {
      en: "These extra hours were cancelled and are off the calendar.",
      es: "Estas horas extra se cancelaron y ya no están en el calendario.",
    },
  },
};

const DECISION_TITLE: Record<HoursDecision, Record<Lang, string>> = {
  approved: { en: "Your Request Is Approved", es: "Su solicitud fue aprobada" },
  declined: { en: "We Can't Approve This Request", es: "No podemos aprobar esta solicitud" },
  cancelled: { en: "Your Change Was Cancelled", es: "Su cambio se canceló" },
};

const STATUS_LABEL: Record<HoursDecision, string> = {
  approved: "Approved / Aprobado",
  declined: "Not approved / No aprobado",
  cancelled: "Cancelled / Cancelado",
};

export function buildHoursDecisionEmail(
  decision: HoursDecision,
  row: HoursRow,
  recipientNames: string[],
): { subject: string; text: string; html: string } {
  const copy = DECISION_COPY[decision][row.kind];
  const title = DECISION_TITLE[decision];
  const note = row.decision_note?.trim() || null;
  const hiEn = escapeHtml(greetingNames(recipientNames, "en"));
  const hiEs = escapeHtml(greetingNames(recipientNames, "es"));
  const p = (html: string) =>
    `<p style="margin:0;font-size:16px;font-family:Arial,Helvetica,sans-serif;">${html}</p>`;
  const divider = `<hr style="border:none;border-top:1px solid #e5e7eb;margin:22px 0 18px;">`;

  const body =
    heroModule({ display: displayTitle(title.en, { size: 32 }) }) +
    gap() +
    textModule(
      p(`Hi <strong>${hiEn}</strong>,`) +
        para(escapeHtml(copy.en)) +
        (note ? para(`Note from Luis: ${escapeHtml(note)}`) : "") +
        para("Questions? Reply to this email.") +
        divider +
        p(`<strong>${escapeHtml(title.es)}</strong>`) +
        para(`Hola <strong>${hiEs}</strong>:`) +
        para(escapeHtml(copy.es)) +
        (note ? para(`Nota de Luis: ${escapeHtml(note)}`) : "") +
        para("¿Preguntas? Respondan a este correo.") +
        signature(),
    ) +
    gap() +
    referenceModule([
      ["Request / Solicitud", escapeHtml(`${KIND_LABEL[row.kind].en} / ${KIND_LABEL[row.kind].es}`)],
      ["When", escapeHtml(hoursWhen(row, "en"))],
      ["Cuándo", escapeHtml(hoursWhen(row, "es"))],
      ...(row.reason ? [["Notes / Notas", escapeHtml(row.reason)] as [string, string]] : []),
      ["Status / Estado", STATUS_LABEL[decision]],
    ]);

  const subject = `${title.en} / ${title.es}: ${KIND_LABEL[row.kind].en}, ${longDate(row.start_date)}`;
  const text = [
    `Hi ${greetingNames(recipientNames, "en")},`,
    copy.en,
    ...(note ? [`Note from Luis: ${note}`] : []),
    `${KIND_LABEL[row.kind].en}: ${hoursWhen(row, "en")}.`,
    "Questions? Reply to this email.",
    "---",
    `Hola ${greetingNames(recipientNames, "es")}:`,
    copy.es,
    ...(note ? [`Nota de Luis: ${note}`] : []),
    `${KIND_LABEL[row.kind].es}: ${hoursWhen(row, "es")}.`,
    "¿Preguntas? Respondan a este correo.",
  ].join("\n\n");

  return { subject, text, html: emailShell({ title: title.en, preview: copy.en, body }) };
}
