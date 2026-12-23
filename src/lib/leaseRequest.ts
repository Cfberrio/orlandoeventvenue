// Lessee request link (ClickUp 1dfqjx70y2r + 1dfqjx70rt4): words and formats
// for the bilingual page and the admin Requests tab. The rules themselves live
// in public.lease_request; this file only turns its answers into sentences.

export type Lang = "en" | "es";

export const LANG_LABEL: Record<Lang, string> = { en: "English", es: "Español" };
export type RequestKind = "social" | "closed" | "change" | "extra";
export type HoursKind = Exclude<RequestKind, "social">;

/** "19:30" or "19:30:00" -> "7:30 PM". */
export function timeLabel(hhmm: string, _lang: Lang = "en"): string {
  const [h, m] = hhmm.slice(0, 5).split(":").map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

/** "2026-12-24" -> "Thu, Dec 24, 2026" / "jue, 24 dic 2026" (calendar day, no timezone shift). */
export function dayLabel(day: string, lang: Lang = "en"): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(lang === "es" ? "es-US" : "en-US", {
    weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

export interface HoursSpan {
  date: string;
  start: string;
  end: string;
  all_day?: boolean;
}

export function spanLabel(s: HoursSpan, lang: Lang = "en"): string {
  if (s.all_day) return `${dayLabel(s.date, lang)}, ${lang === "es" ? "todo el día" : "all day"}`;
  return `${dayLabel(s.date, lang)}, ${timeLabel(s.start, lang)} ${lang === "es" ? "a" : "to"} ${timeLabel(s.end, lang)}`;
}

export interface HoursRequestLike {
  kind: HoursKind | "social";
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  ends_next_day: boolean;
}

/** One line for a request: dates, and hours unless it is a closure. */
export function requestWhen(r: HoursRequestLike, lang: Lang = "en"): string {
  const days = r.end_date && r.end_date !== r.start_date
    ? `${dayLabel(r.start_date, lang)} ${lang === "es" ? "al" : "to"} ${dayLabel(r.end_date, lang)}`
    : dayLabel(r.start_date, lang);
  if (r.kind === "closed" || !r.start_time || !r.end_time) return days;
  const next = r.ends_next_day ? (lang === "es" ? " (día siguiente)" : " (next day)") : "";
  return `${days}, ${timeLabel(r.start_time, lang)} ${lang === "es" ? "a" : "to"} ${timeLabel(r.end_time, lang)}${next}`;
}

/** Every half hour of the day, "00:00" to "23:30". */
export const TIME_OPTIONS: string[] = Array.from({ length: 48 }, (_, i) =>
  `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`,
);

/**
 * End times to offer: every half hour plus 11:59 PM. An event ends the same day
 * (Luis 2026-12-22), so it only offers times after its start. The current value
 * always stays in the list so the select never shows another time than the form has.
 */
export function endTimeOptions(kind: RequestKind, start: string, current?: string): string[] {
  const all = [...TIME_OPTIONS, "23:59"];
  const list = kind === "social" ? all.filter((t) => t > start) : all;
  return current && !list.includes(current) ? [...list, current].sort() : list;
}

export const requestLinkUrl = (token: string) => `https://orlandoeventvenue.org/requests/${token}`;

/** Days between two calendar days (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

// ---------------------------------------------------------------- the page
export const KIND_TEXT: Record<RequestKind, Record<Lang, { title: string; help: string }>> = {
  closed: {
    en: { title: "Closed / not using the venue", help: "A holiday or any day you won't use your regular hours. We free those hours." },
    es: { title: "Cerrado / no usarán el local", help: "Un feriado o cualquier día que no usarán su horario. Liberamos esas horas." },
  },
  change: {
    en: { title: "Different hours", help: "You'll come that day, but at other times than usual." },
    es: { title: "Horario distinto", help: "Vendrán ese día, pero en otro horario." },
  },
  extra: {
    en: { title: "Extra hours", help: "Time on top of your regular hours." },
    es: { title: "Horas extra", help: "Tiempo adicional a su horario de siempre." },
  },
  social: {
    en: { title: "Event", help: "An event you host at the venue." },
    es: { title: "Evento", help: "Un evento que ustedes organizan en el local." },
  },
};

export const STATUS_TEXT: Record<"pending" | "approved" | "declined" | "cancelled", Record<Lang, string>> = {
  pending: { en: "Waiting for approval", es: "Esperando aprobación" },
  approved: { en: "Approved", es: "Aprobado" },
  declined: { en: "Declined", es: "No aprobado" },
  cancelled: { en: "Cancelled", es: "Cancelado" },
};

export const T = {
  title: { en: "Dates and hours request", es: "Solicitud de fechas y horarios" },
  subtitle: { en: "For lessees of Orlando Event Venue", es: "Para arrendatarios de Orlando Event Venue" },
  who: { en: "1. Who are you?", es: "1. ¿Quiénes son?" },
  what: { en: "2. What do you need?", es: "2. ¿Qué necesitan?" },
  details: { en: "3. Details", es: "3. Detalles" },
  noticeHours: {
    en: "Please send holiday and special hours at least 30 days ahead. You can still send a later request: it is marked as short notice and Orlando Event Venue decides.",
    es: "Por favor envíen feriados y horarios especiales con al menos 30 días de anticipación. Igual pueden enviar una solicitud más tarde: queda marcada como aviso tardío y Orlando Event Venue decide.",
  },
  onlyRequest: {
    en: "A request is only a request. Nothing changes on the calendar until Orlando Event Venue approves it, and you get an email either way.",
    es: "Una solicitud es solo una solicitud. Nada cambia en el calendario hasta que Orlando Event Venue la apruebe, y les llega un correo con la respuesta.",
  },
  socialRules: {
    en: [
      "Sundays: the earliest start is 7:00 PM.",
      "Third Thursday of every month: 7:00 to 9:00 PM is reserved.",
      "Events start at 9:00 AM or later and end by 11:59 PM on the calendar. If you will stay later, say so in the notes.",
    ],
    es: [
      "Domingos: lo más temprano es a las 7:00 PM.",
      "Tercer jueves de cada mes: de 7:00 a 9:00 PM está reservado.",
      "Los eventos empiezan a las 9:00 AM o después y en el calendario terminan a más tardar a las 11:59 PM. Si se van a quedar más tarde, pónganlo en las notas.",
    ],
  },
  date: { en: "Date", es: "Fecha" },
  firstDay: { en: "First day", es: "Primer día" },
  lastDay: { en: "Last day (only if it is more than one day)", es: "Último día (solo si es más de un día)" },
  start: { en: "Start", es: "Inicio" },
  end: { en: "End", es: "Fin" },
  startSocial: { en: "Start (setup included)", es: "Inicio (incluye montaje)" },
  endSocial: { en: "End (cleanup included)", es: "Fin (incluye limpieza)" },
  pastMidnight: { en: "Ends after midnight", es: "Termina después de medianoche" },
  eventName: { en: "Event name", es: "Nombre del evento" },
  guests: { en: "Expected guests", es: "Invitados esperados" },
  yourName: { en: "Your name", es: "Su nombre" },
  phone: { en: "Phone", es: "Teléfono" },
  notes: { en: "Notes (optional)", es: "Notas (opcional)" },
  notesHoursPh: { en: "Christmas Eve, New Year's, anything we should know", es: "Nochebuena, Año Nuevo, lo que debamos saber" },
  notesSocialPh: {
    en: "Ticketed or free, DJ or performers, vendors, food, and whether you want alcohol (it needs our written OK)",
    es: "Con boletos o gratis, DJ o artistas, vendedores, comida, y si quieren alcohol (necesita nuestra aprobación por escrito)",
  },
  checking: { en: "Checking the calendar…", es: "Revisando el calendario…" },
  open: { en: "That works. Fill in the rest and send.", es: "Eso funciona. Completen lo demás y envíen." },
  regularThen: { en: "Your regular hours then:", es: "Su horario de siempre en esas fechas:" },
  noRegularThen: { en: "You have no regular hours that day.", es: "Ese día no tienen horario regular." },
  shortNotice: {
    en: "Short notice: this is less than {n} days away. You can send it; Orlando Event Venue decides.",
    es: "Aviso tardío: faltan menos de {n} días. Pueden enviarla; Orlando Event Venue decide.",
  },
  send: { en: "Send request", es: "Enviar solicitud" },
  sentTitle: { en: "Request sent", es: "Solicitud enviada" },
  sentBody: {
    en: "Nothing changes on the calendar until Orlando Event Venue approves it. You will get an email with the answer.",
    es: "Nada cambia en el calendario hasta que Orlando Event Venue la apruebe. Les llegará un correo con la respuesta.",
  },
  another: { en: "Send another request", es: "Enviar otra solicitud" },
  upcoming: { en: "Your upcoming requests", es: "Sus próximas solicitudes" },
  loading: { en: "Loading…", es: "Cargando…" },
  inactiveTitle: { en: "This link is not active", es: "Este enlace no está activo" },
  inactiveBody: {
    en: "Ask Orlando Event Venue for the current request link.",
    es: "Pidan a Orlando Event Venue el enlace vigente.",
  },
  busy: {
    en: "Too many requests from this device. Please wait an hour or message us.",
    es: "Demasiadas solicitudes desde este dispositivo. Esperen una hora o escríbannos.",
  },
  failed: {
    en: "Something went wrong. Nothing was saved. Please try again or message us.",
    es: "Algo salió mal. No se guardó nada. Intenten de nuevo o escríbannos.",
  },
  checkFailed: { en: "Could not check that. Please try again.", es: "No pudimos revisarlo. Intenten de nuevo." },
} satisfies Record<string, Record<Lang, string | string[]>>;

export interface ReasonCode {
  code: string;
  date?: string;
  from?: string;
  to?: string;
  earliest?: string;
  minutes?: number;
  hours?: number;
}

/** The database's refusal code -> a sentence in the page's language. */
export function reasonText(r: ReasonCode | null | undefined, lang: Lang): string {
  if (!r?.code) return T.checkFailed[lang];
  const d = (v?: string) => (v ? dayLabel(v, lang) : "");
  const es = lang === "es";
  switch (r.code) {
    case "missing_fields":
      return es ? "Elijan una fecha y las horas." : "Please pick a date and the times.";
    case "pick_tenant":
      return es ? "Primero elijan quiénes son." : "Pick who you are first.";
    case "socials_not_allowed":
      return es ? "Los eventos no están activados para ustedes. Escríbannos." : "Event requests are turned off for you. Message us.";
    case "past_date":
      return es ? `Elijan una fecha desde el ${d(r.earliest)}.` : `Pick a date from ${d(r.earliest)} on.`;
    case "too_far":
      return es ? "Esa fecha está a más de un año. Envíenla más cerca de la fecha." : "That date is more than a year away. Please send it closer to the date.";
    case "social_start_before_9":
      return es ? "Un evento empieza a las 9:00 AM o después." : "An event starts at 9:00 AM or later.";
    case "past_midnight_end":
      return es ? "Si pasa de la medianoche, debe terminar a más tardar a las 4:00 AM." : "If it runs past midnight, it must end by 4:00 AM.";
    case "ends_by_midnight":
      return es
        ? "En el calendario debe terminar a más tardar a las 11:59 PM. Si se van a quedar más tarde, pónganlo en las notas."
        : "On the calendar it must end by 11:59 PM. If you will stay later, say so in the notes.";
    case "too_short":
      return r.minutes === 60
        ? es ? "Debe durar al menos 1 hora." : "It must be at least 1 hour long."
        : es ? `Debe durar al menos ${r.minutes ?? 30} minutos.` : `It must be at least ${r.minutes ?? 30} minutes long.`;
    case "too_long":
      return es ? `Puede durar como máximo ${r.hours} horas.` : `It can be at most ${r.hours} hours long.`;
    case "sunday_before_7":
      return es ? "Los domingos lo más temprano es a las 7:00 PM." : "On Sundays the earliest start is 7:00 PM.";
    case "third_thursday":
      return es
        ? "El tercer jueves de cada mes, de 7:00 a 9:00 PM, está reservado. Empiecen a las 9:00 PM o después, o terminen a las 7:00 PM."
        : "The third Thursday of every month is reserved from 7:00 to 9:00 PM. Start at 9:00 PM or later, or end by 7:00 PM.";
    case "closed":
      return es ? `El local está cerrado el ${d(r.date)}.` : `The venue is closed on ${d(r.date)}.`;
    case "booked":
    case "taken":
      return es
        ? `Esas horas ya están ocupadas el ${d(r.date)}. Elijan otra hora o fecha.`
        : `Those hours are already taken on ${d(r.date)}. Please pick another time or date.`;
    case "own_overlap":
      return es
        ? `Ya tienen una solicitud para el ${d(r.date)}. Esperen esa respuesta o elijan otra fecha.`
        : `You already have a request for ${d(r.date)}. Wait for that answer or pick another date.`;
    case "range_backwards":
      return es ? "El último día es antes del primero." : "The last day is before the first day.";
    case "range_too_long":
      return es ? "Envíen como máximo 2 meses por solicitud." : "Send at most 2 months per request.";
    case "no_regular_hours":
      return r.from === r.to
        ? es ? `No tienen horario regular el ${d(r.from)}, así que no hay nada que liberar.` : `You have no regular hours on ${d(r.from)}, so there is nothing to free.`
        : es ? `No tienen horario regular entre el ${d(r.from)} y el ${d(r.to)}.` : `You have no regular hours between ${d(r.from)} and ${d(r.to)}.`;
    case "change_no_regular":
      return es
        ? `No tienen horario regular el ${d(r.date)}. Elijan "Horas extra".`
        : `You have no regular hours on ${d(r.date)}. Choose "Extra hours" instead.`;
    case "not_pending":
      return es ? "Esa solicitud ya no está pendiente." : "That request is no longer waiting for approval.";
    case "request_busy":
      return es ? "Esa solicitud se está procesando. Intenten de nuevo en unos segundos." : "That request is being approved or declined right now. Try again in a few seconds.";
    case "not_found":
      return es ? "No encontramos esa solicitud." : "That request was not found.";
    case "missing_name":
      return es ? "Escriban su nombre (y el nombre del evento si es un evento)." : "Add your name (and the event name for an event).";
    default:
      return es ? "Esa hora no está disponible." : "That time is not available.";
  }
}

/** Language the page opens in: the saved choice, else the browser's. */
export function initialLang(): Lang {
  try {
    const saved = localStorage.getItem("oev-lease-request-lang");
    if (saved === "en" || saved === "es") return saved;
  } catch {
    // private mode
  }
  return typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("es") ? "es" : "en";
}
