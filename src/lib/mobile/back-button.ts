// Android's system Back (button or gesture) inside the app. iOS has no
// equivalent: the web view has no swipe-back, so this only runs on Android.
//
// Copied from DR (src/lib/mobile/back-button.ts).
//
// Order: an open dialog or sheet closes first; then a screen's own Back button
// (any element marked `data-native-back`, e.g. the login steps inside /app);
// on a section's home screen Back leaves the app (minimize, so the session and
// screen survive); elsewhere it goes back in history, or to the section's home
// when there is no history (the app was opened straight onto that screen, e.g.
// from a notification).

export type BackDecision =
  | { action: "close-dialog" }
  | { action: "page-back" }
  | { action: "ignore" }
  | { action: "minimize" }
  | { action: "history-back" }
  | { action: "navigate"; to: string };

export type BackInput = {
  pathname: string;
  canGoBack: boolean;
  dialogOpen: boolean;
  /** The screen's own Back button: none, usable, or disabled (work in flight). */
  pageBack: "none" | "ready" | "busy";
};

function normalize(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

/**
 * @param roots section home screens, e.g. ["/app", "/admin/pipeline", "/staff"]. A path
 *   under a root (/staff/schedule) falls back to that root; anything else to
 *   the first root.
 */
export function decideBack(input: BackInput, roots: readonly string[]): BackDecision {
  if (input.dialogOpen) return { action: "close-dialog" };
  // A disabled in-page Back means a request is running: stay put rather than
  // leave the app from the middle of a login.
  if (input.pageBack === "busy") return { action: "ignore" };
  if (input.pageBack === "ready") return { action: "page-back" };
  const path = normalize(input.pathname);
  if (roots.includes(path)) return { action: "minimize" };
  if (input.canGoBack) return { action: "history-back" };
  const home = roots.find((r) => path.startsWith(`${r}/`)) ?? roots[0] ?? "/";
  return { action: "navigate", to: home };
}

/** An open Radix dialog, sheet, menu or select: each closes on Escape. */
export function hasOpenDialog(doc: Document = document): boolean {
  return (
    doc.querySelector(
      ["dialog", "alertdialog", "menu", "listbox"].map((r) => `[role="${r}"][data-state="open"]`).join(", "),
    ) !== null
  );
}

/** Closes the top dialog the way the keyboard does: Radix listens for Escape. */
export function closeTopDialog(doc: Document = document): void {
  const target = (doc.activeElement as HTMLElement | null) ?? doc.body;
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
}

/**
 * A long form that keeps nothing until it is submitted (`data-confirm-leave`
 * on its root, the value is the question). Back asks first: an edge swipe must
 * not throw away a half-filled report. iOS has no swipe-back, so no equivalent.
 */
export function mayLeave(doc: Document = document, ask: (q: string) => boolean = (q) => window.confirm(q)): boolean {
  const question = doc.querySelector("[data-confirm-leave]")?.getAttribute("data-confirm-leave");
  return !question || ask(question);
}

/** The screen's own Back control, if it shows one. */
export function findPageBack(doc: Document = document): HTMLElement | null {
  return doc.querySelector<HTMLElement>("[data-native-back]");
}

export function pageBackState(el: HTMLElement | null): BackInput["pageBack"] {
  if (!el) return "none";
  return (el as HTMLButtonElement).disabled ? "busy" : "ready";
}
