// Input parsing for the lease social request link (ClickUp 1dfqjx70rt4).
// Pure: no Deno or network imports, so the tests run it directly. Every rule
// about WHEN a social may happen lives in the database
// (public.lease_social_request); this file only checks shapes.

export type SocialAction = "info" | "check" | "submit";

export interface SocialInput {
  token: string;
  action: SocialAction;
  date: string | null;
  start: string | null;
  end: string | null;
  eventName: string | null;
  guests: number | null;
  contactName: string | null;
  contactPhone: string | null;
  notes: string | null;
}

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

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

/** null = the body is not a request this endpoint answers. */
export function parseSocialInput(body: unknown): SocialInput | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const action = b.action;
  if (action !== "info" && action !== "check" && action !== "submit") return null;
  if (typeof b.token !== "string" || !TOKEN.test(b.token)) return null;

  const date = typeof b.date === "string" && DATE.test(b.date) && realDay(b.date) ? b.date : null;
  const start = typeof b.start === "string" && TIME.test(b.start) ? b.start : null;
  const end = typeof b.end === "string" && TIME.test(b.end) ? b.end : null;
  if (action !== "info" && (!date || !start || !end)) return null;

  let guests: number | null = null;
  if (b.guests !== undefined && b.guests !== null && b.guests !== "") {
    const n = Number(b.guests);
    if (!Number.isInteger(n) || n < 1 || n > 500) return null;
    guests = n;
  }

  return {
    token: b.token,
    action,
    date,
    start,
    end,
    eventName: text(b.event_name, 120),
    guests,
    contactName: text(b.contact_name, 120),
    contactPhone: text(b.contact_phone, 40),
    notes: text(b.notes, 1000),
  };
}

/** Hex SHA-256 of the link token: the database stores only this. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** "19:30" -> "7:30 PM" */
export function formatTime12(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}
