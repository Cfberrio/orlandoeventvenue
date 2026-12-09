// Extra recipients copied on an invoice email (Leases page, ClickUp 1dfqjx6yp68).
//
// The list comes from invoices.cc_emails, written by the admin dashboard. It is
// cleaned again here because the column is only an array of text: drop blanks
// and anything that is not an address, lower-case, remove duplicates and the
// main recipient, and keep at most MAX_INVOICE_CC (the DB check allows 5).

export const MAX_INVOICE_CC = 5;

const EMAIL_RE = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;

export function normalizeInvoiceCc(raw: unknown, primary: string): string[] {
  if (!Array.isArray(raw)) return [];
  const main = String(primary ?? "").trim().toLowerCase();
  const out: string[] = [];
  for (const value of raw) {
    if (typeof value !== "string") continue;
    const email = value.trim().toLowerCase();
    if (!email || !EMAIL_RE.test(email)) continue;
    if (email === main || out.includes(email)) continue;
    out.push(email);
    if (out.length === MAX_INVOICE_CC) break;
  }
  return out;
}
