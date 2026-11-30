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
  ADMIN_CODE_INBOX,
  STAFF_CODE_LENGTH,
  STAFF_CODE_TTL_MINUTES,
  adminLoginLink,
  buildAdminLoginEmail,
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
    const adminLookup = src.indexOf('admin.rpc("get_admin_login_user_id"');
    expect(firstLimit).toBeGreaterThan(-1);
    expect(emailLimit).toBeGreaterThan(firstLimit);
    expect(lookup).toBeGreaterThan(emailLimit);
    expect(adminLookup).toBeGreaterThan(emailLimit);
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
    const send = src.indexOf("sendLoginEmail(\n      staff.email,");
    expect(send).toBeGreaterThan(-1);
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
    expect(src).toContain("buildAdminLoginEmail(");
    expect(src).toContain("sanitizeForSmtp(message.html)");
  });
});

describe("code length (Auth 'Email OTP length' = 8)", () => {
  it("login screen has exactly as many boxes as the emailed code", () => {
    const screen = read("src/components/auth/EmailCodeLogin.tsx");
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

describe("admin branch (one login, D1 = B)", () => {
  const src = read("supabase/functions/staff-login-code/index.ts");
  const adminStart = src.indexOf('admin.rpc("get_admin_login_user_id"');
  const adminEnd = src.indexOf('.from("staff_members")');
  const branch = src.slice(adminStart, adminEnd);

  it("checks the admin account before staff (admin wins) and before any generateLink", () => {
    expect(adminStart).toBeGreaterThan(-1);
    expect(adminStart).toBeLessThan(adminEnd);
    expect(adminStart).toBeLessThan(src.indexOf("generateLink("));
  });

  it("fails closed when the admin lookup errors", () => {
    expect(branch).toMatch(/if \(adminLookupError\) \{[\s\S]*?return json\(500/);
  });

  it("mails the code to the business inbox, never to the typed address", () => {
    expect(branch).toContain("sendLoginEmail(\n        ADMIN_CODE_INBOX,");
    expect(branch).not.toMatch(/sendLoginEmail\(\s*email\b/);
    // exactly one send in the branch, and its first argument is the inbox
    const sends = [...branch.matchAll(/sendLoginEmail\(\s*([A-Za-z_.]+)/g)].map((m) => m[1]);
    expect(sends).toEqual(["ADMIN_CODE_INBOX"]);
    expect(ADMIN_CODE_INBOX).toBe("orlandoeventvenue@gmail.com");
  });

  it("refuses a generated link for a different user than the admin lookup found", () => {
    expect(branch).toContain("adminLink?.user?.id !== adminUserId");
  });

  it("answers exactly like the staff and unknown cases", () => {
    // the only 200 in the branch is the shared ACCEPTED body
    const okReturns = [...branch.matchAll(/return json\(200, ([A-Z_]+)\)/g)].map((m) => m[1]);
    expect(okReturns).toEqual(["ACCEPTED"]);
    expect(branch).not.toMatch(/json\(200, \{/);
  });

  it("never creates an auth user in the admin branch", () => {
    expect(branch).not.toContain("createUser(");
  });
});

describe("admin login email", () => {
  const base = { accountEmail: "admin@orlandoeventvenue.org", code: "11223344", link: "https://orlandoeventvenue.org/auth?token_hash=t" };

  it("names the account and carries the code and link", () => {
    const mail = buildAdminLoginEmail(base);
    expect(mail.subject).toBe("11223344 is your OEV admin login code");
    expect(mail.html).toContain("admin@orlandoeventvenue.org");
    expect(mail.html).toContain(`href="${base.link}"`);
    expect(mail.text).toContain("11223344");
  });

  it("says a new code cancels the old one", () => {
    expect(buildAdminLoginEmail(base).html).toContain("Asking for a new code cancels this one");
    expect(buildStaffLoginEmail({ fullName: "A", code: "1", link: "x" }).html).toContain("Asking for a new code cancels this one");
  });

  it("escapes the account email", () => {
    const { html } = buildAdminLoginEmail({ ...base, accountEmail: "<b>x</b>@y.com" });
    expect(html).not.toContain("<b>x</b>");
  });

  it("links to the admin login page with only the token hash", () => {
    const link = adminLoginLink("a+b", "https://orlandoeventvenue.org/");
    expect(link).toBe("https://orlandoeventvenue.org/auth?token_hash=a%2Bb");
    expect(link).not.toContain("@");
  });
});

describe("admin lookup migration", () => {
  const sql = read("supabase/migrations/20261130200000_admin_login_lookup.sql");

  it("only matches admin accounts that are not deleted or banned", () => {
    expect(sql).toContain("r.role = 'admin'");
    expect(sql).toContain("u.deleted_at IS NULL");
    expect(sql).toContain("u.banned_until IS NULL OR u.banned_until < now()");
  });

  it("is service_role only (does not reveal who is admin to the public)", () => {
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.get_admin_login_user_id(text) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.get_admin_login_user_id(text) TO service_role;");
  });
});
