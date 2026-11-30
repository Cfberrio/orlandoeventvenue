/**
 * Staff OTP login (2026-11-30).
 *
 * Production locations:
 * - email + helpers: supabase/functions/_shared/staff-login.ts
 * - edge function:   supabase/functions/staff-login-code/index.ts
 * - migration:       supabase/migrations/20261130120000_staff_otp_login.sql
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  STAFF_CODE_LENGTH,
  STAFF_CODE_TTL_MINUTES,
  buildStaffLoginEmail,
  normalizeStaffEmail,
  staffLoginLink,
} from "../_shared/staff-login.ts";

const root = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

describe("normalizeStaffEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeStaffEmail("  Maria.Lopez@Gmail.COM ")).toBe("maria.lopez@gmail.com");
  });

  it("rejects non-strings, blanks and malformed addresses", () => {
    for (const bad of [undefined, null, 42, "", "   ", "no-at-sign", "a@b", "a b@c.com", `${"x".repeat(250)}@c.com`]) {
      expect(normalizeStaffEmail(bad)).toBeNull();
    }
  });
});

describe("staffLoginLink", () => {
  it("carries only the token hash, never the email", () => {
    const link = staffLoginLink("abc+/=123", "https://orlandoeventvenue.org/");
    expect(link).toBe("https://orlandoeventvenue.org/staff/login?token_hash=abc%2B%2F%3D123");
    expect(link).not.toContain("@");
  });

  it("defaults to the live domain (.org), not the parked .com", () => {
    expect(staffLoginLink("t")).toMatch(/^https:\/\/orlandoeventvenue\.org\/staff\/login\?/);
  });
});

describe("buildStaffLoginEmail", () => {
  const base = { fullName: "Maria Lopez", code: "48291357", link: "https://orlandoeventvenue.org/staff/login?token_hash=t" };

  it("puts the code in the subject, the html and the text part", () => {
    const mail = buildStaffLoginEmail(base);
    expect(mail.subject).toBe("48291357 is your OEV staff login code");
    expect(mail.html).toContain("48291357");
    expect(mail.text).toContain("48291357");
  });

  it("uses the shared OEV shell (logo, footer contact) and the sign-in link", () => {
    const { html, text } = buildStaffLoginEmail(base);
    expect(html).toContain("https://orlandoeventvenue.org/email/logo-dark.png");
    expect(html).toContain("3847 E Colonial Dr");
    expect(html).toContain(`href="${base.link}"`);
    expect(text).toContain(base.link);
  });

  it("greets by first name and states the real expiry", () => {
    const { html, text } = buildStaffLoginEmail(base);
    expect(html).toContain("Hi Maria, here is your login code");
    expect(text.startsWith("Hi Maria,")).toBe(true);
    expect(html).toContain(`Expires in ${STAFF_CODE_TTL_MINUTES} minutes`);
  });

  it("does not tell staff to keep a short-lived code for their records", () => {
    const { html } = buildStaffLoginEmail(base);
    expect(html).toContain("This is an automated email.");
    expect(html).not.toContain("keep it for your records");
  });

  it("escapes the staff name", () => {
    const { html } = buildStaffLoginEmail({ ...base, fullName: "<img src=x onerror=alert(1)> Doe" });
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img");
  });

  it("falls back to a neutral greeting without a name", () => {
    const { html, text } = buildStaffLoginEmail({ ...base, fullName: "  " });
    expect(html).toContain("Here is your login code");
    expect(text.startsWith("Hi,")).toBe(true);
  });
});

describe("staff-login-code edge function contract", () => {
  const src = read("supabase/functions/staff-login-code/index.ts");
  const config = read("supabase/config.toml");

  it("is public at the gateway (caller is not signed in yet)", () => {
    expect(config).toMatch(/\[functions\.staff-login-code\]\s*\nverify_jwt = false/);
  });

  it("rate-limits by IP and by email before any lookup", () => {
    const firstLimit = src.indexOf("claimRateSlot(admin, clientIp(req)");
    const emailLimit = src.indexOf("claimRateSlot(admin, email.slice(0, 64)");
    const lookup = src.indexOf('.from("staff_members")');
    expect(firstLimit).toBeGreaterThan(-1);
    expect(emailLimit).toBeGreaterThan(firstLimit);
    expect(lookup).toBeGreaterThan(emailLimit);
  });

  it("only serves active staff, matched exactly (no ilike wildcards)", () => {
    expect(src).toContain('.eq("email", email)');
    expect(src).toContain('.eq("is_active", true)');
    expect(src).not.toMatch(/\.ilike\("email"/);
  });

  it("answers unknown emails exactly like sent ones", () => {
    expect(src).toMatch(/if \(!staff\) \{[\s\S]*?return json\(200, ACCEPTED\);/);
  });

  it("checks the error of every write", () => {
    expect(src).toContain("if (createError)");
    expect(src).toContain("if (linkError ||");
    expect(src).toContain("if (linkStaffError)");
  });

  it("never grants the user_roles 'staff' role (it carries full write on bookings)", () => {
    expect(src).not.toMatch(/from\("user_roles"\)[\s\S]{0,40}\.(insert|upsert|update)\(/);
  });

  it("refuses to open dashboard accounts (any user_roles row) with an emailed code", () => {
    const roleCheck = src.indexOf('.from("user_roles")');
    const send = src.indexOf("client.send(");
    expect(roleCheck).toBeGreaterThan(-1);
    expect(roleCheck).toBeLessThan(send);
    expect(src).toMatch(/if \(\(roles \?\? \[\]\)\.length > 0\) \{[\s\S]*?return json\(200, ACCEPTED\);/);
  });

  it("releases a stale user_id link before re-linking (user_id is UNIQUE)", () => {
    expect(src.indexOf("update({ user_id: null })")).toBeLessThan(src.indexOf("update({ user_id: userId })"));
  });

  it("does not report a failed send when only SMTP close fails", () => {
    expect(src).toMatch(/try \{\s*await client\.close\(\);\s*\} catch/);
  });

  it("sends the code through the shared email design system", () => {
    expect(src).toContain("buildStaffLoginEmail(");
    expect(src).toContain("sanitizeForSmtp(message.html)");
  });
});

describe("code length (Auth 'Email OTP length' = 8)", () => {
  it("login screen has exactly as many boxes as the emailed code", () => {
    const screen = read("src/pages/staff/StaffLogin.tsx");
    expect(STAFF_CODE_LENGTH).toBe(8);
    expect(screen).toContain(`const CODE_LENGTH = ${STAFF_CODE_LENGTH};`);
  });

  it("edge function flags a code of unexpected length", () => {
    const src = read("supabase/functions/staff-login-code/index.ts");
    expect(src).toContain("otp.length !== STAFF_CODE_LENGTH");
  });
});

describe("staff OTP migration", () => {
  const sql = read("supabase/migrations/20261130120000_staff_otp_login.sql");

  it("links staff_members to auth users", () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS user_id uuid UNIQUE REFERENCES auth\.users\(id\)/);
  });

  it("limits staff_members to the caller's own row (no co-worker pay rates)", () => {
    expect(sql).toMatch(/"Active staff can read own staff row"[\s\S]*?USING \(user_id = auth\.uid\(\)/);
  });

  it("adds read-only policies for signed-in active staff", () => {
    const policies = sql.match(/CREATE POLICY[\s\S]*?;/g) ?? [];
    expect(policies).toHaveLength(4);
    for (const p of policies) {
      expect(p).toContain("FOR SELECT TO authenticated");
      expect(p).toContain("public.is_active_staff(auth.uid())");
    }
  });

  it("keeps is_active_staff away from anon", () => {
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.is_active_staff(uuid) FROM PUBLIC, anon;");
  });
});
