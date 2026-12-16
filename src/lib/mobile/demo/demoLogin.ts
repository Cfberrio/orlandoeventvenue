// Fixed-code sign-in for Apple's reviewers, who cannot receive the emailed
// code. The code is the password of two accounts that have no access in the
// database (see demoBackend.ts); Supabase Auth checks it and rate-limits it.
// iOS app only.

import { isNativePlatform } from "../platform";

export const DEMO_EMAILS: readonly string[] = [
  "appreview-staff@orlandoeventvenue.org",
  "appreview-office@orlandoeventvenue.org",
];

export function isDemoLogin(email: string, native: boolean = isNativePlatform()): boolean {
  return native && DEMO_EMAILS.includes(email.trim().toLowerCase());
}
