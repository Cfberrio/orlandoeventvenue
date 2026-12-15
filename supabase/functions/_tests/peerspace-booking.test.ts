import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  alertDue, buildOfficeEmail, buildReviewEmail, classifySubject, dueMessage, extractContact, guestMessage,
  isAuthenticPeerspace, nameKey, officeReason, parseBookedEmail, parseGuestMessage, parseTimeRange, relayAddress,
  type ThreadRow, toBase64Body, venueMs,
} from "../_shared/peerspace-booking.ts";

const H = 60 * 60 * 1000;
const AUTH = "mx.google.com;       dkim=pass header.i=@mandrillapp.com;       dkim=pass header.i=@peerspace.com;       spf=pass smtp.mailfrom=x@mandrillapp.com;       dmarc=pass (p=QUARANTINE sp=QUARANTINE dis=NONE) header.from=peerspace.com";
const HEADERS = [
  { name: "Delivered-To", value: "orlandoeventvenue@gmail.com" },
  { name: "Authentication-Results", value: AUTH },
  { name: "Reply-To", value: '"Franck J." <prod-6b0e18000000000000000000@reply.peerspace.com>' },
];
const SUBJECT = "Franck J. booked your space on Mon, Mar 22, 2027";
// Layout copied from the real 12/01/2026 email (CRLF, hair spaces, wrapped quote).
const BODY = [
  "   Franck J. booked your space on Mon, Mar 22, 2027", "<http://track.peerspace.com/track/click/1>", "", "   ", " ", "",
  "  Franck J. booked your space", "", " Send them a message to coordinate their arrival.", "", " ", "", "  Franck J.", " ",
  " ​​", "", " ", "  ", " ", "", "  Message from Franck J.:", "", " Baby Shower",
  " \"Hi Luis, I'm booking your space for a baby shower on", "March 22, 5:00–10:30 pm, about 40–50 guests.", "Thanks!\"", " ", "",
  "  Send message", "<http://track.peerspace.com/track/click/2>", "", "", "  Reply to this email to message Franck J.", "", " ", "",
  "  Booking details", "", " ", "", "   Space ", " Party and Event Hall with LED Wall Stage for 90 Guests", "",
  "3847 E Colonial Dr, Orlando, FL 32803", "", "  Attendees ", " 50", "  Date and time ", " Mon, Mar 22, 2027",
  "5:00 PM - 10:30 PM EDT", "", "  Payout ", " $426.80", "", " ", "  View booking", "<http://track.peerspace.com/track/click/3>",
  "   Payment details ", "   Space rental ", " $533.50", "   Service Fee ", " -$106.70", "   Payout ", " *$426.80*",
].join("\r\n");

const message = (text: string, when = "Mon, Mar 22, 2027, 5:00 PM - 10:30 PM") => [
  "( http://url9220.peerspace.com/ls/click?upn=u001 )", "", "Franck J sent you a message", "", "Franck J", "​", "",
  "Message from Franck J:", "", ...text.split("\n"), "", "",
  "*Stay safe on Peerspace:* Note that Peerspace support will never contact you via messaging.", "Reply ( http://url9220.peerspace.com/x )",
  "Reply to this email to message Franck J", "", "Inquiry details", "*Party and Event Hall*", "Date and time", "", when, "", "Attendees", "50",
].join("\r\n");

const parsed = parseBookedEmail(SUBJECT, BODY, HEADERS);
if (!parsed.ok) throw new Error(parsed.reason);
const BOOKING = parsed.booking;

const row = (over: Partial<ThreadRow> = {}): ThreadRow => ({
  ...BOOKING, id: "r1", contactEmail: null, contactPhone: null, guestRepliedAt: null, cancelledAt: null, bookingId: null,
  ps01SentAt: null, ps01ClaimedAt: null, ps02SentAt: null, ps02ClaimedAt: null, ps03SentAt: null, ps03ClaimedAt: null,
  lastAlertAt: null, ...over,
});
const NOW = Date.parse("2026-12-15T15:00:00Z");
const ago = (h: number) => new Date(NOW - h * H).toISOString();
const welcomed = (h: number) => ({ ps01ClaimedAt: ago(h), ps01SentAt: ago(h) });

describe("which emails count", () => {
  it("classifies every subject seen on the account", () => {
    expect(classifySubject(SUBJECT)).toBe("booked");
    expect(classifySubject("Seth J sent you a new message")).toBe("message");
    for (const s of [
      "Jah’Nease M. declined your invite to book", "Your invite to Torrance K. has expired", "Your invite to book was sent to Seth J.",
      "You have unread messages", "Event listing submitted for Event Venue", "Your bank account information", "Your event listing is live!",
    ]) expect(classifySubject(s), s).toBe("other");
  });
  it("sends cancellations and unknown booking emails to a person", () => {
    expect(classifySubject("Franck J. canceled their booking")).toBe("cancelled");
    expect(classifySubject("Your booking has been cancelled")).toBe("cancelled");
    expect(classifySubject("Seth J. accepted your invite to book")).toBe("unknown_booking");
  });
  it("trusts only Gmail's own verdict for peerspace.com", () => {
    expect(isAuthenticPeerspace("Peerspace <team@peerspace.com>", HEADERS)).toBe(true);
    expect(isAuthenticPeerspace("Peerspace <team@peerspace.co>", HEADERS)).toBe(false);
    expect(isAuthenticPeerspace("team@peerspace.com", [{ name: "Authentication-Results", value: AUTH.replace("dmarc=pass", "dmarc=fail") }, ...HEADERS])).toBe(false);
    expect(isAuthenticPeerspace("team@peerspace.com", [])).toBe(false);
  });
  it("answers only Peerspace's relay", () => {
    expect(relayAddress(HEADERS)).toBe("prod-6b0e18000000000000000000@reply.peerspace.com");
    for (const v of ["a@evil.com", "x@reply.peerspace.com.evil.com", "<x@reply.peerspace.com>, b@evil.com".replace("<x@reply.peerspace.com>", "<b@evil.com>")]) {
      expect(relayAddress([{ name: "Reply-To", value: v }]), v).toBeNull();
    }
  });
});

describe("parseBookedEmail", () => {
  it("reads the real layout", () => {
    expect(BOOKING).toEqual({
      guestName: "Franck J.", firstName: "Franck", activity: "Baby Shower", eventDate: "2027-03-22", startTime: "17:00", endTime: "22:30",
      guests: 50, payout: 426.8, replyTo: "prod-6b0e18000000000000000000@reply.peerspace.com",
    });
  });
  it("gives up instead of sending a half-filled message", () => {
    const bad = (s: string, b: string, h = HEADERS) => parseBookedEmail(s, b, h).ok;
    expect(bad(SUBJECT, BODY.replace("5:00 PM - 10:30 PM EDT", "All day"))).toBe(false);
    expect(bad(SUBJECT, BODY.replace("5:00 PM - 10:30 PM EDT", "8:00 PM - 1:00 AM EDT"))).toBe(false);
    expect(bad(SUBJECT.replace("Mar 22", "Mar 23"), BODY)).toBe(false);
    expect(bad(SUBJECT, BODY.replace(" Baby Shower\r\n", ""))).toBe(false);
    expect(bad(SUBJECT, BODY, HEADERS.slice(0, 2))).toBe(false);
  });
  it("reads time ranges with either dash", () => {
    expect(parseTimeRange("10:00 AM – 2:00 PM EST")).toEqual(["10:00", "14:00"]);
    expect(parseTimeRange("12:00 PM - 12:30 PM")).toEqual(["12:00", "12:30"]);
  });
});

describe("guest replies", () => {
  it("reads the message and its booking date", () => {
    const m = parseGuestMessage("Franck J sent you a new message", message("franck@example.com\n407-555-0142"));
    expect(m).toEqual({ guestName: "Franck J", text: "franck@example.com\n407-555-0142", eventDate: "2027-03-22", startTime: "17:00" });
    expect(nameKey("Franck J.")).toBe(nameKey("Franck J"));
    expect(nameKey("Seth J CSC")).toBe(nameKey("Seth J."));
  });
  it("finds email and cell in the ways people write them", () => {
    for (const [t, email, phone] of [
      ["Sure! Email: Ana.Lopez@Gmail.com and cell (407) 555-0142.", "ana.lopez@gmail.com", "(407) 555-0142"],
      ["1. a@b.co 2. 4075550142", "a@b.co", "4075550142"],
      ["1) a@b.co 2)407-555-0142", "a@b.co", "407-555-0142"],
      ["a@b.co 1.407.555.0142", "a@b.co", "407.555.0142"],
      ["1. a@b.co\n2. 407.555.0142", "a@b.co", "407.555.0142"],
      ["a@b.co +1 407 555 0142", "a@b.co", "+1 407 555 0142"],
      ["a@b.co, +57 300 555 0142", "a@b.co", "+57 300 555 0142"],
    ]) expect(extractContact(t as string), t as string).toEqual({ email, phone });
  });
  it("does not take a date for a phone, nor swallow what follows it", () => {
    expect(extractContact("Event is 03-22-2027 12pm, a@b.co")).toEqual({ email: "a@b.co", phone: null });
    expect(extractContact("10-22-2027 1030 a@b.co").phone).toBeNull();
    expect(extractContact("call 407-555-0142 50 guests a@b.co").phone).toBe("407-555-0142");
    expect(extractContact("407-555-0142 or (407) 555 0142").phone).toBe("(407) 555 0142"); // same number twice
    expect(extractContact("407-555-0142 or 321-555-0199").phone).toBeNull();
  });
  it("does not guess", () => {
    expect(extractContact("We are 50 people on 3/22/2027 from 5:00 to 10:30, $426.80")).toEqual({ email: null, phone: null });
    expect(extractContact("a@b.co or c@d.co")).toEqual({ email: null, phone: null });
    expect(extractContact("team@peerspace.com")).toEqual({ email: null, phone: null });
  });
});

describe("guest copy, word for word", () => {
  it("P-PS01", () => {
    expect(guestMessage("ps01", BOOKING)).toBe(
      "Hi Franck, welcome! Your Baby Shower on Monday, March 22, 5 PM–10:30 PM is confirmed. We're glad to have you.\n\n" +
      "To get you set up, please reply with:\n1. Best email\n2. Cell phone number\n\n" +
      "We'll send your event details there: your reservation number, reminders, and your Event Page, where your door code shows up 1 hour before you start.\n\n" +
      "Questions anytime, just message here.\n\nLuis, Orlando Event Venue");
  });
  it("P-PS02 and P-PS03", () => {
    expect(guestMessage("ps02", BOOKING)).toBe("Hi Franck, just checking in. Could you send your email and cell number? We need them to send your door access and reminders for Monday, March 22. Thank you!");
    expect(guestMessage("ps03", BOOKING)).toBe("Got it, thank you! You'll get an email from us shortly with your reservation number. On event day, your door code appears on your Event Page 1 hour before 5 PM. See you Monday, March 22!");
  });
  it("has no links, labels, placeholders, payment or alcohol", () => {
    for (const c of ["ps01", "ps02", "ps03"] as const) {
      expect(guestMessage(c, BOOKING)).not.toMatch(/https?:|www\.|\.org|P-PS|[{}]|undefined|null|payment|invoice|alcohol|bartender|\$/i);
    }
  });
  it("keeps its line breaks through base64", () => {
    const b64 = toBase64Body(guestMessage("ps01", BOOKING));
    expect(Math.max(...b64.split("\r\n").map((l) => l.length))).toBeLessThanOrEqual(76);
    expect(Buffer.from(b64, "base64").toString("utf8").replace(/\r\n/g, "\n")).toBe(guestMessage("ps01", BOOKING));
  });
});

describe("what is due", () => {
  it("welcome, then one reminder after 24 h, then thanks", () => {
    expect(dueMessage(row(), NOW)).toBe("ps01");
    expect(dueMessage(row(welcomed(23.9)), NOW)).toBeNull();
    expect(dueMessage(row(welcomed(24)), NOW)).toBe("ps02");
    expect(dueMessage(row({ ...welcomed(60), ps02ClaimedAt: ago(30), ps02SentAt: ago(30) }), NOW)).toBeNull();
    const got = { ...welcomed(5), guestRepliedAt: ago(0), contactEmail: "a@b.co", contactPhone: "4075550142" };
    expect(dueMessage(row(got), NOW)).toBe("ps03");
    expect(dueMessage(row({ ...got, ps03ClaimedAt: ago(0) }), NOW)).toBeNull();
  });
  it("never repeats a claimed message and stays quiet when it should", () => {
    expect(dueMessage(row({ ps01ClaimedAt: ago(1) }), NOW)).toBeNull();
    expect(dueMessage(row({ ...welcomed(30), guestRepliedAt: ago(2) }), NOW)).toBeNull();
    expect(dueMessage(row({ ...welcomed(30), bookingId: "b1" }), NOW)).toBeNull();
    expect(dueMessage(row({ guestRepliedAt: ago(1) }), NOW)).toBe("ps01"); // wrote before the welcome
    expect(dueMessage(row({ ...welcomed(30), guestRepliedAt: ago(31) }), NOW)).toBe("ps02");
    expect(dueMessage(row({ cancelledAt: ago(1) }), NOW)).toBeNull();
    expect(dueMessage(row(), Date.parse("2027-03-22T21:00:00Z"))).toBeNull(); // 5 PM EDT, started
  });
  it("tells the office when a person is needed", () => {
    expect(officeReason(row(welcomed(5)), NOW)).toBeNull();
    expect(officeReason(row({ ...welcomed(60), ps02ClaimedAt: ago(25), ps02SentAt: ago(25) }), NOW)).toBe("no_contact");
    expect(officeReason(row({ ...welcomed(5), guestRepliedAt: ago(1), contactEmail: "a@b.co" }), NOW)).toBe("needs_reply");
    expect(officeReason(row({ contactEmail: "a@b.co", contactPhone: "4075550142" }), NOW)).toBe("enter_booking");
    expect(officeReason(row({ contactEmail: "a@b.co", contactPhone: "4075550142", bookingId: "b1" }), NOW)).toBeNull();
    expect(officeReason(row({ ps01ClaimedAt: ago(1) }), NOW)).toBe("send_failed");
    expect(officeReason(row(welcomed(1)), Date.parse("2027-03-22T15:00:00Z"))).toBe("no_contact");
  });
  it("alerts at once, then daily", () => {
    expect(alertDue(row(), "no_contact", null, NOW)).toBe(true);
    expect(alertDue(row({ lastAlertAt: ago(23) }), "no_contact", "no_contact", NOW)).toBe(false);
    expect(alertDue(row({ lastAlertAt: ago(1) }), "enter_booking", "needs_reply", NOW)).toBe(true);
    expect(alertDue(row({ lastAlertAt: ago(24) }), "no_contact", "no_contact", NOW)).toBe(true);
  });
  it("converts venue time in winter and summer", () => {
    expect(venueMs("2027-01-30", "10:00")).toBe(Date.parse("2027-01-30T15:00:00Z"));
    expect(venueMs("2027-03-22", "17:00")).toBe(Date.parse("2027-03-22T21:00:00Z"));
  });
});

describe("office emails and wiring", () => {
  it("lists what the External wizard asks for, escaped", () => {
    const m = buildOfficeEmail("enter_booking", row({ activity: "<b>Party</b>", contactEmail: "a@b.co", contactPhone: "4075550142" }));
    for (const s of ["03/22/2027", "5 PM to 10:30 PM", "50", "$426.80", "Franck J.", "a@b.co", "4075550142"]) expect(m.text).toContain(s);
    expect(m.html).not.toContain("<b>Party</b>");
    expect(buildReviewEmail("<x>", "r").html).not.toContain("<x>");
  });
  it("function is gated, claims before sending, and the tables are closed", () => {
    const fn = readFileSync("supabase/functions/peerspace-booking-messages/index.ts", "utf8");
    expect(fn).toContain("authorizeInternalCaller");
    expect(fn.indexOf(".is(claimed, null)")).toBeLessThan(fn.indexOf("plain: guestMessage("));
    const sql = readFileSync("supabase/migrations/20261215150000_peerspace_booking_messages.sql", "utf8");
    expect(sql.match(/ENABLE ROW LEVEL SECURITY/g)).toHaveLength(2);
    expect(sql).toContain("FROM anon, authenticated");
    expect(readFileSync("supabase/config.toml", "utf8")).toContain("[functions.peerspace-booking-messages]\nverify_jwt = false");
  });
});
