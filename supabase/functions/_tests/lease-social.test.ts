import { describe, expect, it } from "vitest";
import { formatTime12, hashToken, parseSocialInput } from "../_shared/lease-social";

describe("lease-social input", () => {

const TOKEN = "a".repeat(43);

it("info needs only a valid token", () => {
  const r = parseSocialInput({ action: "info", token: TOKEN });
  expect(r?.action).toEqual("info");
  expect(r?.date).toEqual(null);
});

it("bad token or action is refused", () => {
  expect(parseSocialInput({ action: "info", token: "short" })).toEqual(null);
  expect(parseSocialInput({ action: "info", token: TOKEN + "<script>" })).toEqual(null);
  expect(parseSocialInput({ action: "delete", token: TOKEN })).toEqual(null);
  expect(parseSocialInput(null)).toEqual(null);
});

it("check and submit need date, start and end", () => {
  expect(parseSocialInput({ action: "check", token: TOKEN, date: "2027-01-02" })).toEqual(null);
  expect(parseSocialInput({ action: "submit", token: TOKEN, date: "2027-01-02", start: "20:00", end: "25:00" })).toEqual(null);
  expect(parseSocialInput({ action: "check", token: TOKEN, date: "2027-02-31", start: "20:00", end: "23:00" })).toEqual(null);
  expect(parseSocialInput({ action: "check", token: TOKEN, date: "01/02/2027", start: "20:00", end: "23:00" })).toEqual(null);
  const r = parseSocialInput({ action: "check", token: TOKEN, date: "2027-01-02", start: "20:00", end: "01:00" });
  expect([r?.date, r?.start, r?.end]).toEqual(["2027-01-02", "20:00", "01:00"]);
});

it("guests must be a whole number 1 to 500", () => {
  const base = { action: "submit", token: TOKEN, date: "2027-01-02", start: "20:00", end: "23:00" };
  expect(parseSocialInput({ ...base, guests: 0 })).toEqual(null);
  expect(parseSocialInput({ ...base, guests: 2.5 })).toEqual(null);
  expect(parseSocialInput({ ...base, guests: 501 })).toEqual(null);
  expect(parseSocialInput({ ...base, guests: "40" })?.guests).toEqual(40);
  expect(parseSocialInput({ ...base, guests: "" })?.guests).toEqual(null);
});

it("text fields are trimmed, capped and stripped of control characters", () => {
  const r = parseSocialInput({
    action: "submit", token: TOKEN, date: "2027-01-02", start: "20:00", end: "23:00",
    event_name: "  Salsa\nNight  ", contact_name: "x".repeat(300), notes: "   ",
  });
  expect(r?.eventName).toEqual("Salsa Night");
  expect(r?.contactName?.length).toEqual(120);
  expect(r?.notes).toEqual(null);
});

it("hashToken is hex sha-256", async () => {
  expect(await hashToken("abc")).toEqual("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

it("formatTime12", () => {
  expect(formatTime12("00:00")).toEqual("12:00 AM");
  expect(formatTime12("12:30")).toEqual("12:30 PM");
  expect(formatTime12("19:00")).toEqual("7:00 PM");
});
});
