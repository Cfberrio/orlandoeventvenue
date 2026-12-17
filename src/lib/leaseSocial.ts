// Helpers for the lease social request link (ClickUp 1dfqjx70rt4).

/** Every half hour of the day, "00:00" to "23:30". */
export const SOCIAL_TIME_OPTIONS: string[] = Array.from({ length: 48 }, (_, i) =>
  `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`,
);

/** "19:30" or "19:30:00" -> "7:30 PM" */
export function formatSocialTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

/** "2027-01-02" -> "Sat, Jan 2, 2027" (calendar day, no timezone shift). */
export function formatSocialDate(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

/** A new random link token (256 bits, URL safe). */
export function newSocialToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Hex SHA-256, the only form of the token the database keeps. */
export async function hashSocialToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

export const socialLinkUrl = (token: string) => `https://orlandoeventvenue.org/social/${token}`;
