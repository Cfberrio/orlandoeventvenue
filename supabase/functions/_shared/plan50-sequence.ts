// PLAN50 (Event Planning Kit) follow-up rules. ClickUp 1dfqjx71bpc, Luis
// 2026-12-22: 4 touches in total, 2 texts and 2 emails.
//   E01 + S01 - on submit (S01 waits for 9 AM if the lead signs up at night)
//   S02       - 24 hours after S01
//   E03       - 48 hours after E01 ("Ready to finalize your event?")
// E02, S03 and S04 are retired. The texts live in the GHL workflow
// "Popup – SMS only (A)"; the emails are sent from Supabase.
//
// The sequence ends as soon as the lead replies, books a tour, books the venue
// or opts out. GHL applies that to the texts; findStopReason applies the same
// rule to the email.
//
// Pure apart from the injected fetch, so the edge vitest suite can run it.

const HOUR_MS = 60 * 60 * 1000;

export const FOLLOW_UP_DELAY_HOURS = 48;
/** Older than this, the follow-up is dropped: a "just checking in" weeks late reads as spam. */
export const FOLLOW_UP_MAX_AGE_HOURS = 7 * 24;

/** Email 1 must have gone out inside this range for the follow-up to be due. */
export function followUpRange(now: Date): { from: string; to: string } {
  return {
    from: new Date(now.getTime() - FOLLOW_UP_MAX_AGE_HOURS * HOUR_MS).toISOString(),
    to: new Date(now.getTime() - FOLLOW_UP_DELAY_HOURS * HOUR_MS).toISOString(),
  };
}

export type StopReason = "opted_out" | "appointment" | "replied";

interface DndSetting {
  status?: string;
}
export interface GhlContact {
  id: string;
  dnd?: boolean;
  dndSettings?: Record<string, DndSetting | undefined> | null;
}
export interface GhlMessage {
  direction?: string;
  dateAdded?: string;
}

/** DND for everything, or STOP on SMS, or an email opt-out. */
export function hasOptedOut(contact: GhlContact): boolean {
  if (contact.dnd === true) return true;
  return ["SMS", "Email"].some((channel) => {
    const status = contact.dndSettings?.[channel]?.status;
    return status === "active" || status === "permanent";
  });
}

/** Any inbound text, call or email since the lead signed up. */
export function hasReplied(messages: GhlMessage[], since: string): boolean {
  const sinceMs = Date.parse(since);
  return messages.some((m) => m.direction === "inbound" && Date.parse(m.dateAdded ?? "") >= sinceMs);
}

/** US numbers to E.164, the format GHL stores. Null when it is not a usable number. */
export function e164(phone: string | null | undefined): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return null;
}

/** The parts of the GHL responses read below. */
interface GhlBody {
  contact?: GhlContact | null;
  events?: unknown[];
  conversations?: { id: string }[];
  messages?: { messages?: GhlMessage[] };
}

export interface GhlAccess {
  tokens: string[];
  locationId: string;
  fetchFn: typeof fetch;
}

const GHL_BASE = "https://services.leadconnectorhq.com";
const GHL_TIMEOUT_MS = 10_000;

/** GET with each token in turn: the configured tokens do not all carry the same scopes. */
async function ghlGet(ghl: GhlAccess, path: string, params: Record<string, string> = {}): Promise<GhlBody> {
  const query = new URLSearchParams(params).toString();
  let lastError = "no GHL token configured";
  for (const token of ghl.tokens) {
    const res = await ghl.fetchFn(`${GHL_BASE}${path}${query ? `?${query}` : ""}`, {
      headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" },
      signal: AbortSignal.timeout(GHL_TIMEOUT_MS),
    });
    if (res.ok) return await res.json();
    await res.body?.cancel();
    lastError = `GHL ${path.split("/")[1]} returned ${res.status}`;
    if (res.status !== 401 && res.status !== 403) break;
  }
  throw new Error(lastError);
}

/**
 * Why the sequence must end for this lead, or null to go on. Throws when GHL
 * cannot be read: the caller then holds the email and retries on the next run,
 * because an unread STOP must never turn into another message.
 */
export async function findStopReason(
  ghl: GhlAccess,
  lead: { email: string; phone: string | null; created_at: string },
): Promise<StopReason | null> {
  // By email and by phone: a guest who books with another address keeps the phone.
  const phone = e164(lead.phone);
  const lookups: Record<string, string>[] = [{ email: lead.email.trim().toLowerCase() }];
  if (phone) lookups.push({ number: phone });

  const contacts = new Map<string, GhlContact>();
  for (const lookup of lookups) {
    const body = await ghlGet(ghl, "/contacts/search/duplicate", { locationId: ghl.locationId, ...lookup });
    if (body?.contact?.id) contacts.set(body.contact.id, body.contact);
  }

  for (const contact of contacts.values()) {
    if (hasOptedOut(contact)) return "opted_out";

    const appointments = await ghlGet(ghl, `/contacts/${contact.id}/appointments`);
    if (!Array.isArray(appointments?.events)) throw new Error("GHL appointments: unexpected response");
    // Tours and bookings both create one. Same check as the GHL workflow before S02.
    if (appointments.events.length > 0) return "appointment";

    const found = await ghlGet(ghl, "/conversations/search", {
      locationId: ghl.locationId,
      contactId: contact.id,
    });
    if (!Array.isArray(found?.conversations)) throw new Error("GHL conversations: unexpected response");
    for (const conversation of found.conversations) {
      const body = await ghlGet(ghl, `/conversations/${conversation.id}/messages`, { limit: "100" });
      const messages = body?.messages?.messages;
      if (!Array.isArray(messages)) throw new Error("GHL messages: unexpected response");
      if (hasReplied(messages, lead.created_at)) return "replied";
    }
  }
  return null;
}
