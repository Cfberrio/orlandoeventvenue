import { supabase } from "@/integrations/supabase/client";

// ClickUp 1dfqjx6wzvp (2026-12-03): the staff portal failed in every staff
// browser from 11/30 to 12/3 and nobody knew until a staff member complained.
// Every browser error now goes to client_errors (via log_client_error) and
// shows up in the next daily-health-check email.
//
// The reporter must never break the page or loop: it swallows its own
// failures, reports each distinct error once per page load, and stops after
// MAX_REPORTS_PER_LOAD.

export type ErrorSource = "window" | "promise" | "render" | "query" | "mutation";

export const MAX_REPORTS_PER_LOAD = 20;
/** window/promise errors (often third-party) cannot use up the slots our own code paths need. */
export const MAX_GLOBAL_REPORTS_PER_LOAD = 12;

const sent = new Set<string>();
let globalSent = 0;

/** Errors that are not ours to fix: extensions, cross-origin noise, browser quirks. */
const NOISE = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i,
  /chrome-extension:\/\//i,
  /moz-extension:\/\//i,
  /safari-extension:\/\//i,
  // Visitor's connection dropped: not a page bug. A real backend outage is
  // caught by the server-side checks.
  /^(TypeError: )?Failed to fetch$/i,
  /^(TypeError: )?Load failed$/i,
  /NetworkError when attempting to fetch resource/i,
  /AbortError|The user aborted a request/i,
  /Non-Error promise rejection captured/i,
  // Old JS chunks after a publish: AppErrorBoundary reloads the tab.
  /dynamically imported module|Importing a module script failed|Loading chunk \d+ failed/i,
];

/**
 * Expired sign-in, handled by the session code. 42501 (permission denied / RLS)
 * is deliberately NOT here: a grant or policy that blocks everyone is exactly
 * what this must catch (the popup outage was a 42501).
 */
const SESSION_CODES = new Set(["PGRST301", "PGRST303"]);
const SESSION_MESSAGES = /JWT expired|Invalid Refresh Token|refresh_token_not_found/i;

/**
 * Strip what identifies a person or opens a door: emails, long tokens, UUIDs,
 * invoice and reservation numbers. Also folds one bug on many bookings into
 * one fingerprint.
 */
export function redact(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, ":id")
    .replace(/\bINV-[A-Z0-9]+\b/gi, "INV-:n")
    .replace(/\bOEV-[A-Z0-9]+\b/gi, "OEV-:n")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "<token>");
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  if (typeof err === "string") return err;
  const msg = (err as { message?: unknown } | null)?.message;
  if (typeof msg === "string" && msg) return msg;
  try {
    return JSON.stringify(err) ?? String(err);
  } catch {
    return String(err);
  }
}

export function shouldReport(message: string, stack?: string | null, err?: unknown): boolean {
  if (!message) return false;
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === "string" && SESSION_CODES.has(code)) return false;
  if (SESSION_MESSAGES.test(message)) return false;
  return !NOISE.some((re) => re.test(message) || (stack ? re.test(stack) : false));
}

export function reportClientError(source: ErrorSource, err: unknown, context?: string): void {
  try {
    const base = errorMessage(err);
    const raw = context ? `[${context}] ${base}` : base;
    const rawStack = err instanceof Error ? err.stack ?? null : null;
    if (!shouldReport(raw, rawStack, err)) return;
    const message = redact(raw);
    const stack = rawStack ? redact(rawStack) : null;
    const isGlobal = source === "window" || source === "promise";
    const key = `${source}|${message}`;
    if (sent.has(key) || sent.size >= MAX_REPORTS_PER_LOAD) return;
    if (isGlobal && globalSent >= MAX_GLOBAL_REPORTS_PER_LOAD) return;
    sent.add(key);
    if (isGlobal) globalSent++;
    void supabase
      .rpc("log_client_error" as never, {
        p_source: source,
        p_message: message.slice(0, 500),
        p_stack: stack ? stack.slice(0, 2000) : null,
        p_path: typeof window !== "undefined" ? redact(window.location.pathname) : null,
        p_user_agent: typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 300) : null,
      } as never)
      .then(
        () => undefined,
        () => undefined,
      );
  } catch {
    // Reporting must never throw into the page.
  }
}

let installed = false;

export function installGlobalErrorReporting(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => {
    reportClientError("window", event.error ?? event.message);
  });
  window.addEventListener("unhandledrejection", (event) => {
    reportClientError("promise", event.reason);
  });
}

/** Test hook. */
export function resetErrorReporterForTests(): void {
  sent.clear();
  globalSent = 0;
}
