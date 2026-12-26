/**
 * PLAN50 sequence: 4 touches, 2 texts and 2 emails (ClickUp 1dfqjx71bpc,
 * Luis 2026-12-22). Email 2 is retired; Email 3 goes out 48 hours after
 * Email 1, unless the lead replied, booked a tour, booked or opted out.
 *
 * Run: bun run test:edge
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { smtpBody } from "../_shared/smtp-body.ts";
import {
  e164,
  findStopReason,
  followUpRange,
  hasOptedOut,
  hasReplied,
} from "../_shared/plan50-sequence.ts";

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");
const drip = read("process-discount-drip/index.ts");
const kit = read("send-discount-email/index.ts");

const isDue = (email1: string, now: string) => {
  const { from, to } = followUpRange(new Date(now));
  const at = new Date(email1).toISOString();
  return at >= from && at <= to;
};

describe("follow-up timing", () => {
  const email1 = "2026-12-15T10:11:18.471Z";

  it("is due 48 hours after Email 1, not before", () => {
    expect(isDue(email1, "2026-12-16T10:15:00Z")).toBe(false); // 24h: nothing by email
    expect(isDue(email1, "2026-12-17T10:11:18Z")).toBe(false);
    expect(isDue(email1, "2026-12-17T10:11:19Z")).toBe(true);
  });

  it("is dropped after 7 days, so old leads never get a surprise email", () => {
    expect(isDue(email1, "2026-12-22T10:00:00Z")).toBe(true);
    expect(isDue(email1, "2026-12-22T10:15:00Z")).toBe(false);
  });
});

describe("stop rules", () => {
  const since = "2026-12-15T10:11:17Z";

  it("reads DND and STOP, and ignores inactive settings", () => {
    expect(hasOptedOut({ id: "1", dnd: true, dndSettings: { SMS: { status: "inactive" } } })).toBe(true);
    expect(hasOptedOut({ id: "1", dnd: false, dndSettings: { SMS: { status: "active" } } })).toBe(true);
    expect(hasOptedOut({ id: "1", dnd: false, dndSettings: { Email: { status: "permanent" } } })).toBe(true);
    expect(hasOptedOut({ id: "1", dnd: false, dndSettings: { SMS: { status: "inactive" } } })).toBe(false);
    expect(hasOptedOut({ id: "1" })).toBe(false);
  });

  it("counts only inbound messages since signup", () => {
    expect(hasReplied([{ direction: "inbound", dateAdded: "2026-12-16T12:00:00Z" }], since)).toBe(true);
    expect(hasReplied([{ direction: "inbound", dateAdded: "2026-12-01T12:00:00Z" }], since)).toBe(false);
    expect(hasReplied([{ direction: "outbound", dateAdded: "2026-12-16T12:00:00Z" }], since)).toBe(false);
  });

  it("formats phones the way GHL stores them", () => {
    expect(e164("(407) 555-0123")).toBe("+14075550123");
    expect(e164("1 407 555 0123")).toBe("+14075550123");
    expect(e164("")).toBeNull();
    expect(e164(null)).toBeNull();
  });

  const lead = { email: "Lead@Example.com", phone: "(407) 555-0100", created_at: since };

  /** Fake GHL: byEmail and byPhone are contacts; the rest hangs off the contact id. */
  function ghl(opts: {
    byEmail?: object;
    byPhone?: object;
    events?: Record<string, object[]>;
    messages?: object[];
    status?: (path: string, token: string) => number;
    tokens?: string[];
  }) {
    const calls: string[] = [];
    const fetchFn = (async (input: string, init: RequestInit) => {
      const url = new URL(input);
      calls.push(url.pathname);
      const token = (init.headers as Record<string, string>).Authorization.replace("Bearer ", "");
      const status = opts.status?.(url.pathname, token) ?? 200;
      let body: unknown = {};
      if (url.pathname === "/contacts/search/duplicate") {
        body = { contact: (url.searchParams.has("email") ? opts.byEmail : opts.byPhone) ?? null };
      } else if (url.pathname.endsWith("/appointments")) {
        body = { events: opts.events?.[url.pathname.split("/")[2]] ?? [] };
      } else if (url.pathname === "/conversations/search") {
        body = { conversations: [{ id: "conv" }] };
      } else {
        body = { messages: { messages: opts.messages ?? [] } };
      }
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return { access: { tokens: opts.tokens ?? ["t1"], locationId: "loc", fetchFn }, calls };
  }

  it("goes on when the lead never engaged", async () => {
    const { access } = ghl({ byEmail: { id: "a" }, messages: [{ direction: "outbound", dateAdded: "2026-12-16T14:00:00Z" }] });
    expect(await findStopReason(access, lead)).toBeNull();
  });

  it("goes on when GHL has no contact for the lead", async () => {
    expect(await findStopReason(ghl({}).access, lead)).toBeNull();
  });

  it("stops on a reply, a tour or booking, and an opt-out", async () => {
    const reply = ghl({ byEmail: { id: "a" }, messages: [{ direction: "inbound", dateAdded: "2026-12-16T12:00:00Z" }] });
    expect(await findStopReason(reply.access, lead)).toBe("replied");
    const tour = ghl({ byEmail: { id: "a" }, events: { a: [{ id: "x" }] } });
    expect(await findStopReason(tour.access, lead)).toBe("appointment");
    expect(await findStopReason(ghl({ byEmail: { id: "a", dnd: true } }).access, lead)).toBe("opted_out");
  });

  it("finds a guest who booked with another email by phone", async () => {
    const { access } = ghl({ byEmail: { id: "a" }, byPhone: { id: "b" }, events: { b: [{ id: "x" }] } });
    expect(await findStopReason(access, lead)).toBe("appointment");
  });

  it("tries the next token on 401/403, and throws when GHL cannot be read", async () => {
    const second = ghl({ byEmail: { id: "a" }, tokens: ["t1", "t2"], status: (_p, t) => (t === "t1" ? 401 : 200) });
    expect(await findStopReason(second.access, lead)).toBeNull();
    const denied = ghl({ byEmail: { id: "a" }, status: (p) => (p.startsWith("/conversations") ? 403 : 200) });
    await expect(findStopReason(denied.access, lead)).rejects.toThrow("403");
    await expect(findStopReason(ghl({ tokens: [] }).access, lead)).rejects.toThrow("no GHL token");
  });
});

describe("source guards", () => {
  it("the drip sends Email 3 only, after the stop check, inside the range", () => {
    expect(drip).toContain("email_number: 3 }");
    expect(drip).not.toContain("email_2_sent_at");
    expect(drip).toContain('.gte("email_1_sent_at", range.from)');
    expect(drip).toContain('.lte("email_1_sent_at", range.to)');
    expect(drip.indexOf("await findStopReason(")).toBeGreaterThan(-1);
    expect(drip.indexOf("await findStopReason(")).toBeLessThan(drip.indexOf("await sendFollowUp("));
  });

  it("send-discount-email no longer has Email 2", () => {
    expect(kit).toContain("[1, 3].includes(emailNumber)");
    expect(kit).not.toMatch(/generateEmail2HTML|email_2_sent_at|A Quick Note From Luis/);
    expect(kit).toContain('if (emailNumber === 3) claim = claim.not("email_1_sent_at", "is", null)');
  });
});

describe("E01 copy approved by Luis 2026-12-26 (ClickUp 1dfqjx71pp1)", () => {
  const e01 = kit.slice(kit.indexOf("function generateEmail1HTML"), kit.indexOf("OEV-LM-E03"));

  it("has the approved subject and preview", () => {
    expect(kit).toContain('1: "What did you forget? Your planning guide"');
    expect(kit).toContain('1: "Plus $50 off when you book"');
  });

  it("has every approved line, word for word", () => {
    for (const line of [
      "Hi ${firstName},",
      "I'm Luis, and I think you're planning an event?",
      "Ten tabs open, venues that never call back, and a price that changes every time you ask",
      "To ease the pain, I put together a planning guide for you: ${link(KIT_URL)}",
      "When you're ready to book, use the code <strong>${escapeHtml(couponCode)}</strong> for $50 off",
      "Everything is online: ${link(WEBSITE_URL)}",
      "But if you need help, we're here",
    ]) {
      expect(e01).toContain(line);
    }
    expect(kit).toContain("Luis, Orlando Event Venue<br>");
  });

  it("links to the guide and the home page only", () => {
    expect(e01).not.toMatch(/BOOKING_URL|TOUR_URL/);
  });
});

describe("email body encoding", () => {
  it("never puts a dot on the wire, and decodes back to the same text", () => {
    const text = "Hola Verónica\n\nhttps://orlandoeventvenue.org\n.\nend";
    const { mimeContent } = smtpBody(text, `<a href="https://orlandoeventvenue.org">${"x".repeat(200)}</a>`);
    for (const part of mimeContent) {
      expect(part.content).not.toContain(".");
      expect(part.content.split("\r\n").every((l) => l.length <= 76)).toBe(true);
    }
    expect(Buffer.from(mimeContent[0].content, "base64").toString("utf8")).toBe(text.replace(/\n/g, "\r\n"));
  });

  it("the kit email uses it", () => {
    expect(kit).toContain("...smtpBody(");
    expect(kit).not.toMatch(/^\s*html: emailHTML/m);
  });
});
