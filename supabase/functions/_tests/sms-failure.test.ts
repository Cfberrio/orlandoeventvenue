import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildMonitorBrokenEmail,
  buildSmsFailureEmail,
  explainSmsError,
  extractErrorCode,
  type GhlMessage,
  isRecentFailedSms,
  phoneKey,
  preferBooking,
  SMS_FAILURE_LOOKBACK_MS,
  toFailure,
} from "../_shared/sms-failure.ts";

// Shape copied from the real GHL message for Keshie's R1 (11/19, error 21408).
const KESHIE: GhlMessage = {
  id: "55rNEncYHzNdS37Yp6EK",
  conversationId: "UPnpfHvnJgVLklmoni0P",
  contactId: "l4ZD1mgw6PKK0kYbOY4T",
  messageType: "TYPE_SMS",
  direction: "outbound",
  status: "failed",
  error: "Error 21408 - Your account is not allowed to send SMS to this country or region.",
  source: "workflow",
  to: "+12428107879",
  body: "Hi Keshie, your event is tomorrow.\n\nYour live door code and arrival steps are on your Event Page",
  dateAdded: "2026-11-19T15:32:17.020Z",
};
const SENT_MS = Date.parse("2026-11-19T15:32:17.020Z");

describe("isRecentFailedSms", () => {
  it("flags Keshie's failed R1 inside the window", () => {
    expect(isRecentFailedSms(KESHIE, SENT_MS - 1000)).toBe(true);
  });
  it("flags undelivered the same as failed", () => {
    expect(isRecentFailedSms({ ...KESHIE, status: "undelivered" }, SENT_MS - 1000)).toBe(true);
  });
  it("ignores delivered, inbound, email, and messages older than the window", () => {
    expect(isRecentFailedSms({ ...KESHIE, status: "delivered" }, 0)).toBe(false);
    expect(isRecentFailedSms({ ...KESHIE, direction: "inbound" }, 0)).toBe(false);
    expect(isRecentFailedSms({ ...KESHIE, messageType: "TYPE_EMAIL" }, 0)).toBe(false);
    expect(isRecentFailedSms(KESHIE, SENT_MS + 1)).toBe(false);
  });
  it("needs an id and a conversation to claim and link", () => {
    expect(isRecentFailedSms({ ...KESHIE, id: undefined }, 0)).toBe(false);
    expect(isRecentFailedSms({ ...KESHIE, conversationId: undefined }, 0)).toBe(false);
  });
  it("accepts numeric timestamps and rejects garbage dates", () => {
    expect(isRecentFailedSms({ ...KESHIE, dateAdded: SENT_MS }, SENT_MS)).toBe(true);
    expect(isRecentFailedSms({ ...KESHIE, dateAdded: "not a date" }, 0)).toBe(false);
  });
  it("looks back 3 hours so a missed 15-min run is caught by the next", () => {
    expect(SMS_FAILURE_LOOKBACK_MS).toBe(3 * 60 * 60 * 1000);
  });
});

describe("error codes", () => {
  it("extracts the 5-digit carrier code", () => {
    expect(extractErrorCode(KESHIE.error)).toBe("21408");
    expect(extractErrorCode("Error 30006 - Landline or non-mobile number.")).toBe("30006");
    expect(extractErrorCode("")).toBeNull();
    expect(extractErrorCode(undefined)).toBeNull();
  });
  it("tells the office what to do for each code seen in production", () => {
    expect(explainSmsError("21408").meaning).toMatch(/International/);
    expect(explainSmsError("21408").action).toMatch(/Call or email/);
    expect(explainSmsError("30006").action).toMatch(/Call them back/);
    expect(explainSmsError("30007").meaning).toMatch(/carrier blocked/);
    expect(explainSmsError("21610").action).toMatch(/Do not text/);
    expect(explainSmsError(null).action).toMatch(/GHL/);
  });
});

describe("phoneKey", () => {
  it("matches the same number in different formats", () => {
    expect(phoneKey("+1 (407) 974-5979")).toBe("4079745979");
    expect(phoneKey("4079745979")).toBe("4079745979");
    expect(phoneKey("+12428107879")).toBe("2428107879");
  });
  it("refuses short or empty numbers so they never match by accident", () => {
    expect(phoneKey("5979")).toBeNull();
    expect(phoneKey(null)).toBeNull();
  });
});

describe("preferBooking", () => {
  const today = "2026-12-04";
  it("shows the most recent past booking when all are past (Keshie: Nov 20, not Aug 14)", () => {
    expect(preferBooking({ event_date: "2026-08-14" }, { event_date: "2026-11-20" }, today)).toBe(true);
    expect(preferBooking({ event_date: "2026-11-20" }, { event_date: "2026-08-14" }, today)).toBe(false);
  });
  it("prefers the nearest upcoming event over any past one", () => {
    expect(preferBooking({ event_date: "2026-11-20" }, { event_date: "2026-12-10" }, today)).toBe(true);
    expect(preferBooking({ event_date: "2026-12-10" }, { event_date: "2026-11-30" }, today)).toBe(false);
    expect(preferBooking({ event_date: "2027-01-10" }, { event_date: "2026-12-10" }, today)).toBe(true);
  });
  it("takes the first candidate", () => {
    expect(preferBooking(undefined, { event_date: null }, today)).toBe(true);
  });
});

describe("buildSmsFailureEmail", () => {
  const f = toFailure(KESHIE, "Keshie Young - External");
  const booking = { id: "b1", reservation_number: "OEV-XB332C", full_name: "Keshie Young", event_date: "2026-11-20" };

  it("names the guest, the booking, the action and links the conversation", () => {
    const mail = buildSmsFailureEmail([{ failure: f, booking }], "fSCCE6NpjF7cR5GgzIA0");
    expect(mail.subject).toBe("SMS not delivered: Keshie Young - External");
    expect(mail.html).toContain("OEV-XB332C");
    expect(mail.html).toContain("International number");
    expect(mail.html).toContain("/v2/location/fSCCE6NpjF7cR5GgzIA0/conversations/conversations/UPnpfHvnJgVLklmoni0P");
    expect(mail.text).toContain("Error 21408");
  });

  it("summarises several failures in one email", () => {
    const g = toFailure({ ...KESHIE, id: "x2", to: "+19143472601", error: "Error 30006 - Landline" }, null);
    const mail = buildSmsFailureEmail([{ failure: f, booking }, { failure: g, booking: null }], "L");
    expect(mail.subject).toBe("2 SMS not delivered (Keshie Young - External and others)");
    expect(mail.html).toContain("No booking matched this number");
  });

  it("escapes message text and contact names (GHL data is guest-controlled)", () => {
    const evil = toFailure({ ...KESHIE, body: "<script>x</script>" }, "<img src=x onerror=1>");
    const mail = buildSmsFailureEmail([{ failure: evil, booking: null }], "L");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<img src=x");
    expect(mail.html).toContain("&lt;script&gt;");
  });

  it("monitor email says alerts are down and who to tell", () => {
    const mail = buildMonitorBrokenEmail("GHL /conversations/search returned 401");
    expect(mail.subject).toBe("SMS failure alerts are not working");
    expect(mail.text).toContain("401");
    expect(mail.text).toContain("Cristian");
  });
});

describe("wiring", () => {
  const fn = readFileSync(new URL("../alert-sms-failures/index.ts", import.meta.url), "utf8");
  const migration = readFileSync(
    new URL("../../migrations/20261204200000_sms_failure_alerts.sql", import.meta.url),
    "utf8",
  );
  const config = readFileSync(new URL("../../config.toml", import.meta.url), "utf8");

  it("gates callers and claims each message once before emailing", () => {
    expect(fn).toContain("authorizeInternalCaller");
    expect(fn).toMatch(/ignoreDuplicates: true/);
    expect(fn).toMatch(/\.delete\(\)\.in\(\s*"message_id",\s*freshIds/); // release on failed send
    expect(fn).toMatch(/\.is\("emailed_at", null\)/); // stale-claim self-heal
    expect(fn).toContain("Promise.allSettled"); // one bad conversation does not abort the scan
    expect(fn).toContain("SCAN_DEADLINE_MS");
  });
  it("migration creates the claim table locked to service role and a 15-min cron", () => {
    expect(migration).toContain("message_id      text PRIMARY KEY");
    expect(migration).toContain("REVOKE ALL ON public.sms_failure_alerts FROM anon, authenticated");
    expect(migration).toContain("'*/15 * * * *'");
    expect(migration).toContain("_internal_call_headers()");
  });
  it("config.toml declares the function public at the gateway", () => {
    expect(config).toMatch(/\[functions\.alert-sms-failures\]\s*\nverify_jwt = false/);
  });
});
