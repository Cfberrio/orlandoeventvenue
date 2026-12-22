/**
 * Planning Kit drip send window (ClickUp 1dfqjx71bpc, 2026-12-22).
 *
 * Heaven Stafford signed up at 5:11 AM ET on Dec 15 and got Email 2 at
 * 5:15 AM on Dec 16 and Email 3 at 5:15 AM on Dec 17: the drip sent at the
 * lead's signup clock time. Email 2 and Email 3 now go out only between 9 AM
 * and 7 PM Orlando time, and the kit emails carry the venue's name as sender
 * (bare address showed the Gmail account name, "Trellis Fields").
 *
 * Run: bun run test:edge
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isWithinSendWindow, orlandoHour } from "../_shared/send-window.ts";

const root = resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("send window: 9 AM to 7 PM Orlando", () => {
  it("blocks Heaven's 5:15 AM ET sends (winter, UTC-5)", () => {
    expect(isWithinSendWindow(new Date("2026-12-16T10:15:00Z"))).toBe(false);
    expect(isWithinSendWindow(new Date("2026-12-17T10:15:00Z"))).toBe(false);
  });

  it("opens at exactly 9:00 AM and closes at 7:00 PM ET", () => {
    expect(isWithinSendWindow(new Date("2026-12-16T13:59:59Z"))).toBe(false); // 8:59:59 AM
    expect(isWithinSendWindow(new Date("2026-12-16T14:00:00Z"))).toBe(true); // 9:00 AM
    expect(isWithinSendWindow(new Date("2026-12-16T23:59:59Z"))).toBe(true); // 6:59:59 PM
    expect(isWithinSendWindow(new Date("2026-12-17T00:00:00Z"))).toBe(false); // 7:00 PM
  });

  it("follows daylight saving time (summer, UTC-4)", () => {
    expect(orlandoHour(new Date("2026-07-15T13:00:00Z"))).toBe(9);
    expect(isWithinSendWindow(new Date("2026-07-15T12:59:00Z"))).toBe(false); // 8:59 AM EDT
    expect(isWithinSendWindow(new Date("2026-07-15T13:00:00Z"))).toBe(true); // 9:00 AM EDT
    expect(isWithinSendWindow(new Date("2026-07-15T23:00:00Z"))).toBe(false); // 7:00 PM EDT
  });

  it("midnight reads as hour 0, not 24", () => {
    expect(orlandoHour(new Date("2026-12-16T05:00:00Z"))).toBe(0);
  });

  it("is open for exactly 10 of every 24 hours", () => {
    let open = 0;
    for (let h = 0; h < 24; h++) {
      if (isWithinSendWindow(new Date(Date.UTC(2026, 11, 16, h, 30)))) open++;
    }
    expect(open).toBe(10);
  });
});

describe("drip and kit email source guards", () => {
  const drip = read("supabase/functions/process-discount-drip/index.ts");
  const kit = read("supabase/functions/send-discount-email/index.ts");

  it("the drip checks the window before it claims or sends anything", () => {
    const gate = drip.indexOf("if (!isWithinSendWindow(now))");
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(drip.indexOf('.from("popup_leads")'));
    expect(gate).toBeLessThan(drip.indexOf("sendDripEmail(supabaseUrl"));
  });

  it("kit emails are sent as Orlando Event Venue, never the bare account", () => {
    expect(kit).toContain('from: `"Orlando Event Venue" <${gmailUser}>`');
    expect(kit).not.toMatch(/from:\s*gmailUser\s*,/);
  });

  it("no expiry language in any kit email", () => {
    expect(kit).not.toMatch(/expires?\s+tonight/i);
  });
});
