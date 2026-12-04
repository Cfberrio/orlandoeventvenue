/**
 * Browser errors for the daily health check (ClickUp 1dfqjx6wzvp).
 *
 * The staff portal failed in every staff browser from 11/30 to 12/3 and no
 * server check saw it. Browsers now report to client_errors; this turns the
 * last day of rows into the alert email's issue.
 *
 * Anyone can call log_client_error, so message and path are untrusted text:
 * they are escaped here before they reach the HTML email.
 */
export interface ClientErrorRow {
  source: string;
  message: string;
  path: string | null;
  occurrences: number;
  last_seen: string;
}

export const BROWSER_ERROR_RETENTION_DAYS = 30;

/**
 * What is worth an email. Failures in our own code paths (render crash, a
 * query or save that failed after retries) alert on the first occurrence: the
 * 11/30 outage was a query. Global window/promise errors are often bots,
 * in-app browsers or third-party scripts, so they need repeats.
 */
export const GLOBAL_ERROR_MIN_OCCURRENCES = 5;
const OWN_CODE_SOURCES = new Set(["render", "query", "mutation"]);

export function isAlertWorthy(r: Pick<ClientErrorRow, "source" | "occurrences">): boolean {
  return OWN_CODE_SOURCES.has(r.source) || (Number(r.occurrences) || 0) >= GLOBAL_ERROR_MIN_OCCURRENCES;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function browserErrorIssue(allRows: ClientErrorRow[]) {
  const rows = allRows.filter(isAlertWorthy);
  if (rows.length === 0) return null;
  // Own-code failures first, then by frequency.
  const rank = (r: ClientErrorRow) => (OWN_CODE_SOURCES.has(r.source) ? 1 : 0);
  const sorted = [...rows].sort((a, b) => rank(b) - rank(a) || b.occurrences - a.occurrences);
  const total = sorted.reduce((sum, r) => sum + (Number(r.occurrences) || 0), 0);
  const failed_jobs = sorted.slice(0, 10).map((r) => ({
    reservation_number: escapeHtml(r.path || "(unknown page)"),
    event_date: r.last_seen,
    job_type: `browser ${escapeHtml(r.source)} ×${r.occurrences}`,
    error_message: escapeHtml(r.message),
    failed_at: r.last_seen,
    attempts: r.occurrences,
    function_name: "browser",
  }));
  return {
    type: "browser_errors",
    severity: "HIGH" as const,
    count: rows.length,
    description: `${rows.length} distinct error${rows.length === 1 ? "" : "s"} (${total} occurrence${total === 1 ? "" : "s"}) in visitors' or staff browsers in the last 24 hours. A page may be broken for real users: open the page listed and reproduce.`,
    failed_jobs,
  };
}
