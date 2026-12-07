/**
 * Live Workshop production survey (ClickUp 1dfqjx6y5d8).
 *
 * The client answers it at booking when they pick the `workshop` package
 * (site label "Workshop/Streaming Package"), before paying. The answers are
 * stored on bookings.production_survey (jsonb). The assigned producer
 * (Production staff) reads them in the staff portal with the risky answers
 * flagged first, and replies can do / can't do (why) / cost per hour.
 *
 * Client side is English; producer side is Spanish; the admin screen is
 * English. One question list carries both languages so they cannot drift.
 *
 * Questions are optional on purpose: the task asks for blank answers to be
 * flagged to the producer, who calls the client through GHL when something is
 * missing. Only the price acknowledgement is required before paying.
 */

export const PRODUCTION_SURVEY_VERSION = 1 as const;

export type SurveyLang = "en" | "es";

export interface ProductionSurvey {
  version: typeof PRODUCTION_SURVEY_VERSION;
  eventKind: string;
  eventKindOther: string;
  guests: string;
  need: string;
  platform: string;
  platformOther: string;
  onStage: string;
  movement: string;
  cameras: string;
  music: string;
  screens: string;
  /** HH:mm, 24h. */
  startTime: string;
  ownTechnician: string;
  notes: string;
  /** ISO time the client checked "final production price is confirmed by the producer". */
  acknowledgedAt: string | null;
}

type ChoiceKey =
  | "eventKind"
  | "guests"
  | "need"
  | "platform"
  | "onStage"
  | "movement"
  | "cameras"
  | "music"
  | "screens"
  | "ownTechnician";

export type SurveyQuestionKey = ChoiceKey | "startTime" | "notes";

interface Text {
  en: string;
  es: string;
}

export interface SurveyQuestion {
  key: SurveyQuestionKey;
  number: number;
  kind: "choice" | "time" | "text";
  label: Text;
  help?: Text;
  options?: Array<{ value: string; label: Text }>;
  /** Choice value that opens a free-text "Other" field. */
  otherValue?: string;
  otherKey?: "eventKindOther" | "platformOther";
}

export const SURVEY_QUESTIONS: SurveyQuestion[] = [
  {
    key: "eventKind",
    number: 1,
    kind: "choice",
    label: { en: "What kind of event is it?", es: "¿Qué tipo de evento es?" },
    options: [
      { value: "conference", label: { en: "Conference / workshop", es: "Conferencia / taller" } },
      { value: "training", label: { en: "Training / mastermind", es: "Capacitación / mastermind" } },
      { value: "panel", label: { en: "Panel or interview", es: "Panel o entrevista" } },
      { value: "worship", label: { en: "Worship / concert", es: "Culto / concierto" } },
      { value: "other", label: { en: "Other", es: "Otro" } },
    ],
    otherValue: "other",
    otherKey: "eventKindOther",
  },
  {
    key: "guests",
    number: 2,
    kind: "choice",
    label: { en: "How many guests in the room?", es: "¿Cuántos invitados en el salón?" },
    options: [
      { value: "under_50", label: { en: "Under 50", es: "Menos de 50" } },
      { value: "50_100", label: { en: "50–100", es: "50–100" } },
      { value: "100_plus", label: { en: "100+", es: "Más de 100" } },
    ],
  },
  {
    key: "need",
    number: 3,
    kind: "choice",
    label: { en: "What do you need?", es: "¿Qué necesita?" },
    options: [
      { value: "recording", label: { en: "Recording only", es: "Solo grabación" } },
      { value: "stream", label: { en: "Live stream only", es: "Solo transmisión en vivo" } },
      { value: "both", label: { en: "Recording + live stream", es: "Grabación + transmisión" } },
    ],
  },
  {
    key: "platform",
    number: 4,
    kind: "choice",
    label: { en: "If streaming, where?", es: "Si transmite, ¿dónde?" },
    help: {
      en: "You provide the account login and manage tickets or online access. We provide the technical setup in the room.",
      es: "El cliente pone el usuario y contraseña de la plataforma y maneja los tickets o el acceso en línea. Nosotros ponemos el montaje técnico en el salón.",
    },
    options: [
      { value: "zoom", label: { en: "Zoom", es: "Zoom" } },
      { value: "youtube", label: { en: "YouTube", es: "YouTube" } },
      { value: "facebook", label: { en: "Facebook", es: "Facebook" } },
      { value: "other", label: { en: "Other", es: "Otro" } },
    ],
    otherValue: "other",
    otherKey: "platformOther",
  },
  {
    key: "onStage",
    number: 5,
    kind: "choice",
    label: { en: "How many people on stage at the same time?", es: "¿Cuántas personas en el escenario al mismo tiempo?" },
    options: [
      { value: "1", label: { en: "1", es: "1" } },
      { value: "2", label: { en: "2", es: "2" } },
      { value: "3_plus", label: { en: "3 or more (panel)", es: "3 o más (panel)" } },
    ],
  },
  {
    key: "movement",
    number: 6,
    kind: "choice",
    label: { en: "Will they stay in one spot or walk around?", es: "¿Se quedan en un lugar o caminan por el escenario?" },
    options: [
      { value: "stay", label: { en: "Stay in one spot", es: "Se quedan en un lugar" } },
      { value: "walk", label: { en: "Walk around the stage", es: "Caminan por el escenario" } },
    ],
  },
  {
    key: "cameras",
    number: 7,
    kind: "choice",
    label: { en: "Cameras", es: "Cámaras" },
    options: [
      { value: "1", label: { en: "1 camera (one wide shot)", es: "1 cámara (un plano abierto)" } },
      {
        value: "2",
        label: { en: "2 cameras (adds a camera operator, extra cost)", es: "2 cámaras (se agrega un camarógrafo, costo extra)" },
      },
    ],
  },
  {
    key: "music",
    number: 8,
    kind: "choice",
    label: { en: "Live music?", es: "¿Música en vivo?" },
    help: {
      en: "Music on a stream needs extra setup and may not be possible. Our producer will confirm. Alternative: we play video versions of your songs for online viewers.",
      es: "La música en una transmisión necesita montaje extra y puede que no sea posible. Alternativa: poner versiones en video de sus canciones para quienes ven en línea.",
    },
    options: [
      { value: "no", label: { en: "No", es: "No" } },
      { value: "room", label: { en: "Yes, for the room only", es: "Sí, solo para el salón" } },
      { value: "stream", label: { en: "Yes, and it must be heard on the stream", es: "Sí, y tiene que oírse en la transmisión" } },
    ],
  },
  {
    key: "screens",
    number: 9,
    kind: "choice",
    label: { en: "What's on the screens?", es: "¿Qué va en las pantallas?" },
    options: [
      { value: "laptop", label: { en: "Slides / video from a laptop", es: "Diapositivas / video desde una laptop" } },
      { value: "zoom", label: { en: "Zoom participants", es: "Participantes de Zoom" } },
      { value: "both", label: { en: "Both", es: "Ambos" } },
      { value: "nothing", label: { en: "Nothing", es: "Nada" } },
    ],
  },
  {
    key: "startTime",
    number: 10,
    kind: "time",
    label: { en: "What time does the event start?", es: "¿A qué hora empieza el evento?" },
    help: {
      en: "If it starts before noon, we recommend booking setup time the day before.",
      es: "Si empieza antes del mediodía, se recomienda reservar montaje el día anterior.",
    },
  },
  {
    key: "ownTechnician",
    number: 11,
    kind: "choice",
    label: { en: "Are you bringing your own technician?", es: "¿Trae su propio técnico?" },
    help: {
      en: "Whenever venue equipment is used, one of our technicians is present.",
      es: "Siempre que se usa el equipo del venue, uno de nuestros técnicos está presente.",
    },
    options: [
      { value: "no", label: { en: "No", es: "No" } },
      { value: "yes", label: { en: "Yes", es: "Sí" } },
    ],
  },
  {
    key: "notes",
    number: 12,
    kind: "text",
    label: { en: "Anything else our producer should know?", es: "¿Algo más que el productor deba saber?" },
  },
];

export const SURVEY_ACK_TEXT =
  "I understand the final production price is confirmed by the OEV producer after reviewing this form.";

export const NOTES_MAX_LENGTH = 1000;
export const OTHER_MAX_LENGTH = 120;

export function emptyProductionSurvey(): ProductionSurvey {
  return {
    version: PRODUCTION_SURVEY_VERSION,
    eventKind: "",
    eventKindOther: "",
    guests: "",
    need: "",
    platform: "",
    platformOther: "",
    onStage: "",
    movement: "",
    cameras: "",
    music: "",
    screens: "",
    startTime: "",
    ownTechnician: "",
    notes: "",
    acknowledgedAt: null,
  };
}

/** Q4 only applies when the client streams. */
export function isStreaming(s: Pick<ProductionSurvey, "need">): boolean {
  return s.need === "stream" || s.need === "both";
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function choice(q: SurveyQuestion | undefined, v: unknown): string {
  if (!q?.options || typeof v !== "string") return "";
  return q.options.some((o) => o.value === v) ? v : "";
}

const byKey = (k: SurveyQuestionKey) => SURVEY_QUESTIONS.find((q) => q.key === k);

/**
 * Reads whatever is stored (or typed) into a clean survey: unknown keys are
 * dropped, unknown choice values become blank, text is trimmed and capped.
 * Returns null when there is nothing survey-shaped.
 */
export function normalizeProductionSurvey(raw: unknown): ProductionSurvey | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const s = emptyProductionSurvey();
  const choices: ChoiceKey[] = [
    "eventKind", "guests", "need", "platform", "onStage", "movement", "cameras", "music", "screens", "ownTechnician",
  ];
  for (const k of choices) s[k] = choice(byKey(k), r[k]);
  s.eventKindOther = s.eventKind === "other" ? str(r.eventKindOther, OTHER_MAX_LENGTH) : "";
  if (!isStreaming(s)) s.platform = "";
  s.platformOther = s.platform === "other" ? str(r.platformOther, OTHER_MAX_LENGTH) : "";
  const t = str(r.startTime, 5);
  s.startTime = TIME_RE.test(t) ? t : "";
  s.notes = str(r.notes, NOTES_MAX_LENGTH);
  s.acknowledgedAt = typeof r.acknowledgedAt === "string" && r.acknowledgedAt ? r.acknowledgedAt : null;
  return s;
}

/** What gets written to bookings.production_survey: null unless the package is workshop. */
export function surveyForBooking(pkg: string | undefined, survey: unknown): ProductionSurvey | null {
  if (pkg !== "workshop") return null;
  return normalizeProductionSurvey(survey);
}

export function isAcknowledged(s: ProductionSurvey | null | undefined): boolean {
  return !!s?.acknowledgedAt;
}

/** Questions the client left blank (Q12 is free text, never "blank"; Q4 only when streaming). */
export function blankQuestions(s: ProductionSurvey): SurveyQuestion[] {
  return SURVEY_QUESTIONS.filter((q) => {
    if (q.key === "notes") return false;
    if (q.key === "platform" && !isStreaming(s)) return false;
    const v = s[q.key];
    if (!v) return true;
    if (q.otherKey && v === q.otherValue && !s[q.otherKey]) return true;
    return false;
  });
}

export function answerText(s: ProductionSurvey, q: SurveyQuestion, lang: SurveyLang): string {
  if (q.key === "platform" && !isStreaming(s)) return lang === "es" ? "No aplica (sin transmisión)" : "N/A (no streaming)";
  const v = s[q.key];
  if (!v) return lang === "es" ? "Sin responder" : "Not answered";
  if (q.kind === "time") return formatTime12(v);
  if (q.kind === "text") return v;
  const opt = q.options?.find((o) => o.value === v);
  const label = opt ? opt.label[lang] : v;
  if (q.otherKey && v === q.otherValue) {
    const other = s[q.otherKey];
    return other ? `${label}: ${other}` : label;
  }
  return label;
}

export function formatTime12(hhmm: string): string {
  if (!TIME_RE.test(hhmm)) return hhmm;
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export type SurveyFlagCode = "stream_music" | "two_cameras" | "busy_stage" | "early_start" | "blank";

export interface SurveyFlag {
  code: SurveyFlagCode;
  text: string;
}

/** The answers the producer must see first (task: "What the producer gets"). */
export function surveyFlags(s: ProductionSurvey, lang: SurveyLang): SurveyFlag[] {
  const flags: SurveyFlag[] = [];
  const t = (en: string, es: string) => (lang === "es" ? es : en);

  if (s.music === "stream") {
    flags.push({ code: "stream_music", text: t("Live music must be heard on the stream (Q8)", "Música en vivo que tiene que oírse en la transmisión (P8)") });
  }
  if (s.cameras === "2") {
    flags.push({ code: "two_cameras", text: t("2 cameras: needs a camera operator (Q7)", "2 cámaras: necesita camarógrafo (P7)") });
  }
  if (s.onStage === "3_plus" || s.movement === "walk") {
    const parts: string[] = [];
    if (s.onStage === "3_plus") parts.push(t("3+ people on stage", "3 o más personas en escenario"));
    if (s.movement === "walk") parts.push(t("they walk around", "caminan por el escenario"));
    flags.push({ code: "busy_stage", text: `${parts.join(t(" and ", " y "))} (${t("Q5–6", "P5–P6")})` });
  }
  if (s.startTime && s.startTime < "12:00") {
    flags.push({
      code: "early_start",
      text: t(
        `Starts before noon (${formatTime12(s.startTime)}): no day-before setup on this booking (Q10)`,
        `Empieza antes del mediodía (${formatTime12(s.startTime)}): esta reserva no incluye montaje el día anterior (P10)`,
      ),
    });
  }
  const blanks = blankQuestions(s);
  if (blanks.length > 0) {
    const nums = blanks.map((q) => `${t("Q", "P")}${q.number}`).join(", ");
    flags.push({ code: "blank", text: t(`Not answered: ${nums}`, `Sin responder: ${nums}`) });
  }
  return flags;
}

// --- Producer review ---------------------------------------------------------

export type ProductionDecision = "can_do" | "cannot_do";

export interface ProductionReview {
  decision: ProductionDecision;
  reason: string | null;
  cost_per_hour: number | null;
  reviewed_at: string;
  reviewed_by: string | null;
}

export interface ReviewInput {
  decision: ProductionDecision | "";
  reason: string;
  costPerHour: string;
}

export const REVIEW_REASON_MAX = 1000;
export const REVIEW_COST_MAX = 10000;

/** Same rules as staff_set_production_review in the DB. Returns an error message or null. */
export function reviewError(input: ReviewInput, lang: SurveyLang = "es"): string | null {
  const t = (en: string, es: string) => (lang === "es" ? es : en);
  if (input.decision !== "can_do" && input.decision !== "cannot_do") {
    return t("Choose can do or can't do.", "Elija: se puede o no se puede.");
  }
  const reason = input.reason.trim();
  if (reason.length > REVIEW_REASON_MAX) {
    return t(`Keep it under ${REVIEW_REASON_MAX} characters.`, `El texto no puede pasar de ${REVIEW_REASON_MAX} caracteres.`);
  }
  if (input.decision === "cannot_do") {
    return reason ? null : t("Say why it can't be done.", "Escriba por qué no se puede.");
  }
  const raw = input.costPerHour.trim();
  if (!raw) return t("Enter the cost per hour.", "Escriba el costo por hora.");
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > REVIEW_COST_MAX) {
    return t(`Cost per hour must be a number from 0 to ${REVIEW_COST_MAX}.`, `El costo por hora debe ser un número entre 0 y ${REVIEW_COST_MAX}.`);
  }
  return null;
}

export function normalizeReview(raw: unknown): ProductionReview | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.decision !== "can_do" && r.decision !== "cannot_do") return null;
  const cost = r.cost_per_hour == null ? null : Number(r.cost_per_hour);
  return {
    decision: r.decision,
    reason: typeof r.reason === "string" && r.reason ? r.reason : null,
    cost_per_hour: cost != null && Number.isFinite(cost) ? cost : null,
    reviewed_at: typeof r.reviewed_at === "string" ? r.reviewed_at : "",
    reviewed_by: typeof r.reviewed_by === "string" ? r.reviewed_by : null,
  };
}
