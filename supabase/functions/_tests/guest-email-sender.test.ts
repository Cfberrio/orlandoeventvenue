/**
 * Guest emails carry the venue's name as sender (ClickUp 1dfqjx71epy, 2026-12-22).
 *
 * With a bare address in `from`, the email arrives as
 * `<orlandoeventvenue@gmail.com>`, with no name (checked in received headers).
 * Every guest and staff email must be sent as "Orlando Event Venue". The scan reads each
 * function's index.ts and flags the usual bare forms (`from: gmailUser`,
 * `from: username`, `from: Deno.env.get(...)`).
 *
 * Run: bun run test:edge
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const functionsDir = resolve(__dirname, "..");
const sources = readdirSync(functionsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
  .map((d) => ({ name: d.name, path: resolve(functionsDir, d.name, "index.ts") }))
  .filter((f) => existsSync(f.path))
  .map((f) => ({ name: f.name, src: readFileSync(f.path, "utf8") }));

const NAMED = /from: `"Orlando Event Venue" <\$\{(?:gmailUser|username)\}>`/g;

/** Function -> number of guest or staff emails it sends over SMTP. */
const NAMED_SENDERS: Record<string, number> = {
  "cancel-booking": 1,
  "create-addon-invoice": 1,
  "create-balance-payment-link": 1,
  "create-invoice": 1,
  "lease-hours-decision-email": 1,
  "lease-social-decision-email": 1,
  "peerspace-booking-messages": 1,
  "send-balance-confirmation": 1,
  "send-booking-confirmation": 1,
  "send-discount-email": 1,
  "send-external-booking-confirmation": 1,
  "send-guest-feedback": 1,
  "send-production-schedule-request": 1,
  "send-staff-assignment": 1, // goes to the assigned staff member
  "stripe-webhook": 2, // add-on receipt and invoice payment confirmation
};

/** The office's own inboxes: the only recipients that may get a bare address. */
const OFFICE = ["gmailUser", "VENUE_INBOX", '"orlandoglobalministries@gmail.com"'];

describe("guest email sender name", () => {
  it.each(Object.entries(NAMED_SENDERS))("%s sends as Orlando Event Venue", (name, count) => {
    const fn = sources.find((f) => f.name === name);
    expect(fn, `${name} not found`).toBeDefined();
    expect(fn!.src.match(NAMED) ?? []).toHaveLength(count);
  });

  it("no function sends from the bare address to anyone but the office", () => {
    const offenders: string[] = [];
    for (const { name, src } of sources) {
      for (const m of src.matchAll(/from: (?:gmailUser\b|username\b|Deno\.env)/g)) {
        const to = src.slice(m.index).match(/\bto(?:: *([^,\n]+))?,/)?.[1]?.trim() ?? "to";
        if (!OFFICE.includes(to)) offenders.push(`${name} -> ${to}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
