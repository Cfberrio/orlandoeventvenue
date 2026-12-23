// OEV Lessee Dashboard (ClickUp 1dfqjx71c82): session, API and words.
// The rules live in public.lease_portal / public.lease_request; this file only
// talks to the lessee-portal edge function and turns answers into sentences.
import { supabase } from "@/integrations/supabase/client";
import type { HoursSpan, Lang, ReasonCode, RequestKind } from "@/lib/leaseRequest";

export const LESSEE_CODE_LENGTH = 6;
const SESSION_KEY = "oev-lessee-session";
const PREVIEW_KEY = "oev-lessee-preview";

export type RequestStatus = "pending" | "approved" | "declined" | "cancelled";

export interface PortalRequest {
  id: string;
  kind: RequestKind;
  date: string;
  end_date: string;
  start: string | null;
  end: string | null;
  ends_next_day: boolean;
  event_name?: string | null;
  guests?: number | null;
  notes: string | null;
  contact_name: string;
  contact_phone: string | null;
  status: RequestStatus;
  short_notice: boolean;
  decision_note: string | null;
  withdrawn: boolean;
  cancel_requested: boolean;
  created_at: string;
}

export interface CalendarEntry {
  /** busy = someone else's time; the server never says whose. */
  type: "regular" | "closed" | "change" | "extra" | "social" | "busy";
  status: "approved" | "pending";
  date: string;
  end_date: string;
  start: string | null;
  end: string | null;
  all_day: boolean;
  ends_next_day: boolean;
  label?: string | null;
  request_id?: string;
}

export interface Dashboard {
  ok: true;
  today: string;
  preview: boolean;
  tenant: { id: string; name: string; allows_socials: boolean };
  contact: { name: string; phone: string | null; email: string } | null;
  requests: PortalRequest[];
}

export interface CalendarResponse {
  ok: true;
  from: string;
  to: string;
  today: string;
  entries: CalendarEntry[];
}

export interface PortalResponse {
  ok?: boolean;
  state?: string;
  session?: string;
  reason?: ReasonCode;
  short_notice?: boolean;
  regular_hours?: HoursSpan[];
}

// ---------------------------------------------------------------- session
/** A preview (admin "view as lessee") lives in this tab only and wins. */
export function readSession(): { token: string; preview: boolean } | null {
  try {
    const p = sessionStorage.getItem(PREVIEW_KEY);
    if (p) return { token: p, preview: true };
    const s = localStorage.getItem(SESSION_KEY);
    return s ? { token: s, preview: false } : null;
  } catch {
    return null;
  }
}

export function saveSession(token: string): void {
  try {
    localStorage.setItem(SESSION_KEY, token);
  } catch {
    // private mode: the session lasts until the tab closes
  }
}

export function savePreview(token: string): void {
  try {
    sessionStorage.setItem(PREVIEW_KEY, token);
  } catch {
    // ignore
  }
}

export function clearSession(): void {
  try {
    sessionStorage.removeItem(PREVIEW_KEY);
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}

export async function portalCall<T = PortalResponse>(body: Record<string, unknown>): Promise<T | PortalResponse> {
  const { data, error } = await supabase.functions.invoke("lessee-portal", { body });
  if (error) {
    const status = (error as { context?: { status?: number } }).context?.status;
    return { ok: false, state: status === 429 ? "busy" : status === 400 ? "bad_request" : "error" };
  }
  return (data as T) ?? { ok: false, state: "error" };
}

/** Random 32 bytes, base64url (same shape the edge function issues). */
export function newPreviewToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------- words
export const L = {
  title: { en: "OEV Lessee Dashboard", es: "Panel de arrendatarios OEV" },
  loginLead: {
    en: "Enter the email Orlando Event Venue has on file for your lease. We'll send you a 6-digit code.",
    es: "Escriba el correo que Orlando Event Venue tiene registrado para su contrato. Le enviaremos un código de 6 dígitos.",
  },
  email: { en: "Email Address", es: "Correo" },
  sendCode: { en: "Send Login Code", es: "Enviar código" },
  codeLead: {
    en: "If {email} is on a lease, a code is on its way. It can take a minute; check spam too. A new code cancels the old one.",
    es: "Si {email} está en un contrato, el código va en camino. Puede tardar un minuto; revise también el spam. Un código nuevo cancela el anterior.",
  },
  codeTitle: { en: "Enter the 6-digit code from your email", es: "Escriba el código de 6 dígitos de su correo" },
  code: { en: "6-digit code", es: "Código de 6 dígitos" },
  badCode: { en: "Please enter the 6-digit code.", es: "Escriba el código de 6 dígitos." },
  emailPlaceholder: { en: "your.email@example.com", es: "su.correo@ejemplo.com" },
  signIn: { en: "Sign In", es: "Entrar" },
  otherEmail: { en: "Use a different email", es: "Usar otro correo" },
  resend: { en: "Resend code", es: "Reenviar código" },
  resendIn: { en: "Resend code in {n}s", es: "Reenviar en {n}s" },
  wrongCode: {
    en: "That code is wrong or expired. Use the newest email, or ask for a new code.",
    es: "El código es incorrecto o venció. Use el correo más reciente o pida un código nuevo.",
  },
  badEmail: { en: "Please enter a valid email address.", es: "Escriba un correo válido." },
  noAccess: {
    en: "Not on a lease? Message us at (407) 974-5979.",
    es: "¿No está en un contrato? Escríbanos al (407) 974-5979.",
  },
  signOut: { en: "Sign Out", es: "Salir" },
  preview: {
    en: "Preview: you are seeing this lessee's dashboard as they see it. Read-only.",
    es: "Vista previa: ve el panel como lo ve el arrendatario. Solo lectura.",
  },
  signedInAs: { en: "Signed in as {name}", es: "Conectado como {name}" },
  calendar: { en: "Calendar", es: "Calendario" },
  calendarHelp: {
    en: "Your hours and events at the venue. A request that is waiting for approval has a dashed border; it is not on the venue calendar yet.",
    es: "Sus horarios y eventos en el local. Una solicitud que espera aprobación tiene borde punteado; todavía no está en el calendario del local.",
  },
  calendarView: { en: "Calendar view", es: "Vista del calendario" },
  calendarFailed: { en: "The calendar could not load.", es: "No se pudo cargar el calendario." },
  tryAgain: { en: "Try again", es: "Reintentar" },
  week: { en: "Week", es: "Semana" },
  month: { en: "Month", es: "Mes" },
  today: { en: "Today", es: "Hoy" },
  back: { en: "Back", es: "Atrás" },
  forward: { en: "Forward", es: "Adelante" },
  nothingThatDay: { en: "Nothing on this day.", es: "Nada este día." },
  allDay: { en: "All day", es: "Todo el día" },
  nextDay: { en: "(next day)", es: "(día siguiente)" },
  notAvailable: { en: "Not available", es: "No disponible" },
  keyHours: { en: "Your hours", es: "Sus horarios" },
  requests: { en: "Your requests", es: "Sus solicitudes" },
  noRequests: { en: "No requests yet.", es: "Todavía no hay solicitudes." },
  newRequest: { en: "New request", es: "Nueva solicitud" },
  editRequest: { en: "Change this request", es: "Cambiar esta solicitud" },
  editHelp: {
    en: "Sending this replaces your waiting request. Nothing changes if this one can't be accepted.",
    es: "Al enviarla, reemplaza su solicitud en espera. Si esta no se puede aceptar, nada cambia.",
  },
  cancelEdit: { en: "Keep it as it is", es: "Dejarla como está" },
  change: { en: "Change", es: "Cambiar" },
  withdraw: { en: "Withdraw", es: "Retirar" },
  withdrawConfirm: { en: "Withdraw this request?", es: "¿Retirar esta solicitud?" },
  withdrawn: { en: "Request withdrawn.", es: "Solicitud retirada." },
  askCancel: { en: "Ask to cancel", es: "Pedir cancelación" },
  askCancelTitle: { en: "Ask Orlando Event Venue to cancel this", es: "Pedir a Orlando Event Venue que cancele esto" },
  askCancelHelp: {
    en: "It stays approved until Orlando Event Venue cancels it. You'll get an email.",
    es: "Sigue aprobada hasta que Orlando Event Venue la cancele. Les llegará un correo.",
  },
  askCancelNote: { en: "Anything we should know (optional)", es: "Algo que debamos saber (opcional)" },
  askCancelSend: { en: "Send", es: "Enviar" },
  cancelAsked: { en: "Cancellation asked. Waiting for Orlando Event Venue.", es: "Cancelación pedida. Esperando a Orlando Event Venue." },
  close: { en: "Close", es: "Cerrar" },
  sentBy: { en: "Sent by {name}", es: "Enviada por {name}" },
  shortNotice: { en: "Short notice", es: "Aviso tardío" },
  withdrawnBadge: { en: "Withdrawn", es: "Retirada" },
  cancelAskedBadge: { en: "Cancellation asked", es: "Cancelación pedida" },
  noteFromOev: { en: "Note from Orlando Event Venue: {note}", es: "Nota de Orlando Event Venue: {note}" },
  sessionEnded: { en: "Your session ended. Please sign in again.", es: "Su sesión terminó. Entre de nuevo." },
  regular: { en: "Regular hours", es: "Horario regular" },
  dayOff: { en: "Day off", es: "Día libre" },
  changedHours: { en: "Different hours", es: "Horario distinto" },
  extraHours: { en: "Extra hours", es: "Horas extra" },
  event: { en: "Event", es: "Evento" },
  previewNoActions: { en: "Preview is read-only.", es: "La vista previa es solo lectura." },
} satisfies Record<string, Record<Lang, string>>;

export const fill = (s: string, vars: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));

export function portalReasonText(code: string | undefined, lang: Lang): string | null {
  if (code === "not_pending") {
    return lang === "es"
      ? "Esa solicitud ya no está en espera. Recargue la página."
      : "That request is no longer waiting for approval. Reload the page.";
  }
  if (code === "not_cancellable") {
    return lang === "es"
      ? "Esa solicitud ya no se puede cancelar desde aquí. Escríbanos."
      : "That request can't be cancelled from here anymore. Message us.";
  }
  return null;
}

/** Can this request still be changed or withdrawn / asked to cancel? */
export function requestActions(r: PortalRequest, today: string): { edit: boolean; withdraw: boolean; askCancel: boolean } {
  const ahead = (r.end_date || r.date) >= today;
  return {
    edit: r.status === "pending" && ahead,
    withdraw: r.status === "pending",
    askCancel: r.status === "approved" && ahead && !r.cancel_requested,
  };
}
