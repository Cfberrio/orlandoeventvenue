// Staff portal one-time-code login (2026-11-30).
// Pure helpers for the staff-login-code edge function, kept free of Deno
// imports so vitest can exercise them (supabase/functions/_tests/staff-login.test.ts).

import {
  BRAND,
  CONTACT,
  P,
  displayTitleDuo,
  emailShell,
  escapeHtml,
  heroModule,
  gap,
  primaryButton,
  textModule,
  ticket,
} from "./email-layout.ts";

/** Must match Users → Auth → Email settings → "Email OTP expiration" (3600 s). */
export const STAFF_CODE_TTL_MINUTES = 60;

/**
 * Must match Auth → Email settings → "Email OTP length" (8 on 2026-11-30) and
 * CODE_LENGTH in src/pages/staff/StaffLogin.tsx. generateLink returns a code
 * of the configured length; a login screen with fewer boxes can never match.
 */
export const STAFF_CODE_LENGTH = 8;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Lowercased, trimmed email, or null when it is not a plausible address. */
export function normalizeStaffEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}

/**
 * Link the email button opens. Carries only the hashed token (never the
 * email); the login page exchanges it with supabase.auth.verifyOtp.
 */
export function staffLoginLink(tokenHash: string, siteUrl: string = CONTACT.siteUrl): string {
  return `${siteUrl.replace(/\/+$/, "")}/staff/login?token_hash=${encodeURIComponent(tokenHash)}`;
}

export interface StaffLoginEmailInput {
  fullName: string | null | undefined;
  code: string;
  link: string;
}

export interface StaffLoginEmail {
  subject: string;
  html: string;
  text: string;
}

function firstName(fullName: string | null | undefined): string | null {
  const first = (fullName ?? "").trim().split(/\s+/)[0];
  return first ? first : null;
}

export function buildStaffLoginEmail(input: StaffLoginEmailInput): StaffLoginEmail {
  const name = firstName(input.fullName);
  const safeName = name ? escapeHtml(name) : null;
  const code = escapeHtml(input.code);
  const ttl = STAFF_CODE_TTL_MINUTES;

  const body = [
    heroModule({
      eyebrow: "Staff Portal",
      display: displayTitleDuo("Your login", "code."),
      badge: ticket("One-time code", code, `Expires in ${ttl} minutes`),
      lede: "Enter this code on the staff login screen to open your bookings, or tap the button to sign in on this device.",
      cta: primaryButton("Sign in", input.link),
    }),
    gap(),
    textModule(
      `<p style="${P}margin-top:0;"><strong style="color:${BRAND.ink};">Didn't try to sign in?</strong> Ignore this email. Nobody can open your account without this code.</p>` +
        `<p style="${P}">Never share this code. Orlando Event Venue will never ask you for it by phone, text or email.</p>`,
    ),
    gap(),
  ].join("");

  const html = emailShell({
    title: "Your staff login code",
    preview: `Your staff portal code: ${code}. It expires in ${ttl} minutes.`,
    greeting: safeName ? `Hi ${safeName}, here is your login code` : "Here is your login code",
    body,
    ephemeral: true,
    footerNote: "You are receiving this because someone asked to sign in to the Orlando Event Venue staff portal with this email.",
  });

  const text = [
    name ? `Hi ${name},` : "Hi,",
    "",
    `Your Orlando Event Venue staff login code is: ${input.code}`,
    `It expires in ${ttl} minutes.`,
    "",
    `Or sign in on this device: ${input.link}`,
    "",
    "Didn't try to sign in? Ignore this email. Nobody can open your account without this code.",
    "Never share this code.",
    "",
    `${CONTACT.name} · ${CONTACT.phone}`,
  ].join("\n");

  return {
    subject: `${input.code} is your OEV staff login code`,
    html,
    text,
  };
}
