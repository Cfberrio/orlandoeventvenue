import { describe, expect, it } from "vitest";
import {
  buildHoursDecisionEmail,
  buildVenueRequestEmail,
  greetingNames,
  hoursWhen,
  parseRequestInput,
  timeLabel,
} from "../_shared/lease-request";

const TOKEN = "uttSYk7kTqyHKhdIvgnhMVVN-IsL7By6LjEytUilvJ8";
const DR = "dc1ab772-4152-4b18-ac23-c8f8a5a470c7";

describe("lease request input", () => {
  it("info needs only a token; tenant is optional", () => {
    expect(parseRequestInput({ action: "info", token: TOKEN })?.tenantId).toBeNull();
    expect(parseRequestInput({ action: "info", token: TOKEN, tenant_id: DR.toUpperCase() })?.tenantId).toEqual(DR);
  });

  it("refuses bad tokens, tenants, kinds and dates", () => {
    expect(parseRequestInput({ action: "info", token: "short" })).toBeNull();
    expect(parseRequestInput({ action: "info", token: TOKEN, tenant_id: "D&R" })).toBeNull();
    expect(parseRequestInput({ action: "check", token: TOKEN, kind: "party", date: "2026-12-24" })).toBeNull();
    expect(parseRequestInput({ action: "check", token: TOKEN, kind: "closed", date: "2027-02-31" })).toBeNull();
    expect(parseRequestInput({ action: "check", token: TOKEN, kind: "closed", date: "2026-12-24", end_date: "nope" })).toBeNull();
    expect(parseRequestInput({ action: "delete", token: TOKEN })).toBeNull();
  });

  it("closed needs no times and drops any it gets", () => {
    const p = parseRequestInput({ action: "check", token: TOKEN, kind: "closed", date: "2026-12-24", start: "17:00", end: "04:00" });
    expect(p?.input).toMatchObject({ kind: "closed", date: "2026-12-24", start: null, end: null, end_date: null });
  });

  it("hours kinds need start and end", () => {
    expect(parseRequestInput({ action: "check", token: TOKEN, kind: "extra", date: "2027-01-03", start: "12:00" })).toBeNull();
    const p = parseRequestInput({ action: "submit", token: TOKEN, tenant_id: DR, kind: "change", date: "2026-12-31", start: "18:00", end: "02:00", end_date: "2027-01-05", contact_name: "  Delia\u0000 " });
    expect(p?.input).toMatchObject({ kind: "change", start: "18:00", end: "02:00", end_date: null, contact_name: "Delia" });
  });

  it("guests must be a whole number from 1 to 500", () => {
    expect(parseRequestInput({ action: "submit", token: TOKEN, kind: "social", date: "2027-01-09", start: "19:00", end: "23:00", guests: 0 })).toBeNull();
    expect(parseRequestInput({ action: "submit", token: TOKEN, kind: "social", date: "2027-01-09", start: "19:00", end: "23:00", guests: "60" })?.input.guests).toEqual(60);
  });
});

describe("lease request formatting", () => {
  it("23:59 reads as midnight", () => {
    expect(timeLabel("23:59")).toEqual("midnight");
    expect(timeLabel("23:59:00", "es")).toEqual("medianoche");
    expect(timeLabel("17:00")).toEqual("5:00 PM");
    expect(timeLabel("00:30")).toEqual("12:30 AM");
  });

  it("closed ranges and overnight hours", () => {
    const base = { ends_next_day: false, reason: null, start_time: null, end_time: null };
    expect(hoursWhen({ ...base, kind: "closed", start_date: "2026-12-24", end_date: "2026-12-24" })).toEqual("Thursday, December 24, 2026");
    expect(hoursWhen({ ...base, kind: "closed", start_date: "2026-12-24", end_date: "2026-12-31" })).toContain(" to Thursday, December 31, 2026");
    expect(hoursWhen({ kind: "change", start_date: "2026-12-31", end_date: "2026-12-31", start_time: "18:00:00", end_time: "02:00:00", ends_next_day: true, reason: null }))
      .toEqual("Thursday, December 31, 2026, 6:00 PM to 2:00 AM (next day)");
    expect(hoursWhen({ kind: "extra", start_date: "2027-01-03", end_date: "2027-01-03", start_time: "12:00", end_time: "13:00", ends_next_day: false, reason: null }, "es"))
      .toMatch(/^domingo, 3 de enero de 2027, 12:00 PM a 1:00 PM$/);
  });

  it("greets in both languages", () => {
    expect(greetingNames(["Delia Madera", "Raúl Smill", "D&R business inbox"], "es")).toEqual("Delia, Raúl y D&R");
    expect(greetingNames([], "es")).toEqual("equipo");
  });
});

describe("venue email", () => {
  const base = {
    tenantName: "D&R Production",
    adminUrl: "https://orlandoeventvenue.org/admin/leases/x?tab=requests",
    kind: "closed" as const,
    date: "2026-12-24",
    endDate: null,
    start: null,
    end: null,
    shortNotice: true,
    regularHours: [{ date: "2026-12-24", start: "17:00", end: "23:59" }],
    eventName: null,
    guests: null,
    contactName: "Delia <b>",
    contactPhone: null,
    notes: null,
  };

  it("flags short notice in subject and body and escapes input", () => {
    const e = buildVenueRequestEmail(base);
    expect(e.subject).toEqual("[Short notice] Closed / not using the venue: D&R Production, Thursday, December 24, 2026");
    expect(e.html).toContain("SHORT NOTICE: less than 30 days ahead");
    expect(e.html).toContain("5:00 PM to midnight");
    expect(e.html).toContain("Delia &lt;b&gt;");
    expect(e.html).not.toContain("Delia <b>");
  });

  it("socials use the 14-day flag and show no regular hours row", () => {
    const e = buildVenueRequestEmail({ ...base, kind: "social", start: "20:00", end: "01:00", eventName: "Monthly", shortNotice: false });
    expect(e.subject).toEqual("Event: D&R Production, Thursday, December 24, 2026");
    expect(e.html).not.toContain("SHORT NOTICE");
    expect(e.html).not.toContain("regular hours then");
    expect(e.html).toContain("(next day)");
  });
});

describe("hours decision email", () => {
  const row = {
    kind: "closed" as const,
    start_date: "2026-12-24",
    end_date: "2026-12-24",
    start_time: null,
    end_time: null,
    ends_next_day: false,
    reason: "Christmas Eve",
    decision_note: "Feliz <Navidad>",
  };

  it("is bilingual and carries Luis's note escaped", () => {
    const e = buildHoursDecisionEmail("approved", row, ["Delia Madera", "Raúl Smill"]);
    expect(e.subject).toEqual("Your Request Is Approved / Su solicitud fue aprobada: Closed / not using the venue, Thursday, December 24, 2026");
    expect(e.html).toContain("Hi <strong>Delia and Raúl</strong>");
    expect(e.html).toContain("Hola <strong>Delia y Raúl</strong>");
    expect(e.html).toContain("Feliz &lt;Navidad&gt;");
    expect(e.text).toContain("jueves, 24 de diciembre de 2026");
  });

  it("each decision says what happened to the calendar", () => {
    expect(buildHoursDecisionEmail("declined", row, []).text).toContain("Your hours stay as usual.");
    expect(buildHoursDecisionEmail("cancelled", row, []).text).toContain("back on the calendar");
    const extra = { ...row, kind: "extra" as const, start_time: "12:00", end_time: "13:00" };
    expect(buildHoursDecisionEmail("approved", extra, []).text).toContain("If there is a charge, the invoice comes in a separate email.");
  });
});
