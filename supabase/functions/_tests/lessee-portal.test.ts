import { describe, expect, it } from "vitest";
import {
  buildLesseeCodeEmail,
  buildVenueChangeEmail,
  newLesseeCode,
  newSessionToken,
  normalizeLesseeEmail,
  parsePortalBody,
  portalWhen,
  sha256Hex,
} from "../_shared/lessee-portal";
import { buildVenueRequestEmail } from "../_shared/lease-request";

const SESSION = "uttSYk7kTqyHKhdIvgnhMVVN-IsL7By6LjEytUilvJ8";
const ID = "948ffcc4-7ad0-4583-aaec-042689b9a4f6";

describe("calendar range", () => {
  const cal = (from: unknown, to: unknown) => parsePortalBody({ action: "calendar", session: SESSION, from, to });
  it("passes two real days through and nothing else", () => {
    expect(cal("2026-11-29", "2027-01-02")).toEqual({ action: "calendar", session: SESSION, input: { from: "2026-11-29", to: "2027-01-02" } });
    expect(cal("2027-02-30", "2027-03-01")).toBeNull();
    expect(cal("2027-01-02", "2027-01-01")).toBeNull();
    expect(cal("2027-01-02", undefined)).toBeNull();
  });
});

describe("lessee portal input", () => {
  it("send_code and verify_code need a real email; the code is 6 digits", () => {
    expect(parsePortalBody({ action: "send_code", email: " Delia@Example.COM " })).toEqual({
      action: "send_code",
      email: "delia@example.com",
    });
    expect(parsePortalBody({ action: "send_code", email: "nope" })).toBeNull();
    expect(parsePortalBody({ action: "verify_code", email: "a@b.co", code: "123 456" })).toEqual({
      action: "verify_code",
      email: "a@b.co",
      code: "123456",
    });
    expect(parsePortalBody({ action: "verify_code", email: "a@b.co", code: "12345" })).toBeNull();
    expect(parsePortalBody({ action: "verify_code", email: "a@b.co", code: "12345678" })).toBeNull();
  });

  it("session actions need a session token", () => {
    expect(parsePortalBody({ action: "dashboard" })).toBeNull();
    expect(parsePortalBody({ action: "dashboard", session: "short" })).toBeNull();
    expect(parsePortalBody({ action: "dashboard", session: SESSION })).toEqual({
      action: "dashboard",
      session: SESSION,
      input: {},
    });
    expect(parsePortalBody({ action: "drop_table", session: SESSION })).toBeNull();
  });

  it("withdraw and ask_cancel need a request id; the note is trimmed and capped", () => {
    expect(parsePortalBody({ action: "withdraw", session: SESSION, id: "x" })).toBeNull();
    const r = parsePortalBody({ action: "ask_cancel", session: SESSION, id: ID.toUpperCase(), note: `  ${"a".repeat(600)}\n` });
    expect(r && "input" in r && r.input.id).toBe(ID);
    expect(r && "input" in r && (r.input.note as string).length).toBe(500);
  });

  it("check / submit keep only the fields of their kind", () => {
    const closed = parsePortalBody({
      action: "check", session: SESSION, kind: "closed", date: "2027-01-10", end_date: "2027-01-12",
      start: "10:00", end: "12:00", event_name: "x", guests: 9,
    });
    expect(closed && "input" in closed && closed.input).toMatchObject({
      kind: "closed", date: "2027-01-10", end_date: "2027-01-12", start: null, end: null, event_name: null, guests: null,
    });
    const extra = parsePortalBody({ action: "submit", session: SESSION, kind: "extra", date: "2027-01-10", start: "18:00", end: "02:00", end_date: "2027-01-20", replaces: ID });
    expect(extra && "input" in extra && extra.input).toMatchObject({ end_date: null, start: "18:00", end: "02:00", replaces: ID });
    expect(parsePortalBody({ action: "check", session: SESSION, kind: "change", date: "2027-01-10" })).toBeNull();
    expect(parsePortalBody({ action: "check", session: SESSION, kind: "closed", date: "2027-02-30" })).toBeNull();
    expect(parsePortalBody({ action: "check", session: SESSION, kind: "closed", date: "2027-02-03", replaces: "abc" })).toBeNull();
    expect(parsePortalBody({ action: "submit", session: SESSION, kind: "social", date: "2027-02-03", start: "19:00", end: "23:00", guests: 0 })).toBeNull();
  });
});

describe("codes and sessions", () => {
  it("codes are always 6 digits and skip the biased top of the range", () => {
    expect(newLesseeCode((b) => { b[0] = 42; return b; })).toBe("000042");
    let calls = 0;
    const code = newLesseeCode((b) => {
      calls += 1;
      b[0] = calls === 1 ? 0xffffffff : 7_654_321;
      return b;
    });
    expect(calls).toBe(2);
    expect(code).toBe("654321");
    for (let i = 0; i < 50; i++) expect(newLesseeCode()).toMatch(/^\d{6}$/);
  });

  it("session tokens are 43-char base64url and pass the parser", async () => {
    const t = newSessionToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(parsePortalBody({ action: "dashboard", session: t })).not.toBeNull();
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("normalizes emails", () => {
    expect(normalizeLesseeEmail("X@Y.ORG")).toBe("x@y.org");
    expect(normalizeLesseeEmail(5)).toBeNull();
  });
});

describe("emails", () => {
  it("code email: code in subject, both languages, escaped names", () => {
    const m = buildLesseeCodeEmail({ name: "Delia <b>Madera</b>", tenantName: "D&R Production", code: "042133" });
    expect(m.subject).toBe("042133 is your OEV Lessee Dashboard code");
    expect(m.html).toContain("042133");
    expect(m.html).toContain("D&amp;R Production");
    expect(m.html).not.toContain("<b>Madera");
    expect(m.text).toContain("Su código");
    expect(m.text).toContain("https://orlandoeventvenue.org/lessee");
  });

  it("venue email for a withdraw and a cancel ask", () => {
    const base = {
      tenantName: "FCG Church",
      contactName: "Maria (FCG)",
      adminUrl: "https://orlandoeventvenue.org/admin/leases/t?tab=requests",
      request: { kind: "closed" as const, date: "2027-01-03", end_date: "2027-01-03", start: null, end: null, ends_next_day: false },
      note: null,
    };
    const w = buildVenueChangeEmail({ ...base, action: "withdrawn" });
    expect(w.subject).toBe("Withdrawn: FCG Church, Closed / not using the venue, Sunday, January 3, 2027");
    expect(w.html).toContain("never on the calendar");
    const c = buildVenueChangeEmail({ ...base, action: "cancel_requested", note: "We will come after all <3" });
    expect(c.subject.startsWith("Asks to cancel: FCG Church")).toBe(true);
    expect(c.html).toContain("We will come after all &lt;3");
    expect(c.html).toContain("Peerspace and Google Calendar");
  });

  it("social times read past midnight", () => {
    expect(portalWhen({ kind: "social", date: "2027-01-08", end_date: null, start: "20:00", end: "02:00", ends_next_day: true }))
      .toBe("Friday, January 8, 2027, 8:00 PM to 2:00 AM (next day)");
  });

  it("request email says where it came from and when it replaces a pending one", () => {
    const m = buildVenueRequestEmail({
      tenantName: "D&R Production", adminUrl: "u", kind: "change", date: "2027-01-07", endDate: null,
      start: "18:00", end: "22:00", shortNotice: false, regularHours: [], eventName: null, guests: null,
      contactName: "Delia", contactPhone: null, notes: null, source: "OEV Lessee Dashboard", replacesPending: true,
    });
    expect(m.subject.startsWith("Changed: Different hours")).toBe(true);
    expect(m.html).toContain("Delia, OEV Lessee Dashboard");
    expect(m.html).toContain("The old one is withdrawn");
  });
});
