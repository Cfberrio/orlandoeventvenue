import { toBase64Body } from "./peerspace-booking.ts";

/**
 * Text and HTML parts for denomailer, in base64.
 *
 * denomailer 1.6.0 wraps quoted-printable every 74 characters and does no SMTP
 * dot-stuffing: when a wrapped line starts with ".", the server drops that dot
 * and "orlandoeventvenue.org" arrives as "orlandoeventvenueorg". Where the
 * wrap lands depends on the guest's name. Base64 has no dots.
 */
export function smtpBody(text: string, html: string) {
  return {
    mimeContent: [
      { mimeType: 'text/plain; charset="utf-8"', content: toBase64Body(text), transferEncoding: "base64" as const },
      { mimeType: 'text/html; charset="utf-8"', content: toBase64Body(html), transferEncoding: "base64" as const },
    ],
  };
}
