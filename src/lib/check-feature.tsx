/**
 * check feature: one shared behavior for every form we own (OEV, DR, CTS,
 * St. Joseph, TrellisHUB...). Origin: OEV booking Step 5, ClickUp 1dfqjx6yfkn.
 *
 * Tapping submit with something missing:
 *   (a) does not submit,
 *   (b) scrolls to the first missing item, top to bottom, below any sticky
 *       header, and focuses it,
 *   (c) says in plain words what is missing, under the item and in a summary.
 * Each message disappears as soon as that item is completed.
 *
 * This file is identical in every repo. It has no dependency besides React.
 * Change it in one place and copy it to the others.
 *
 *   const check = useCheckFeature([
 *     { name: "email", ok: isEmail(email), label: "email", message: "Please enter your email." },
 *   ]);
 *   const submit = (e) => { e.preventDefault(); if (!check.run()) return; ... };
 *
 *   <form noValidate onSubmit={submit}>
 *     <CheckField check={check} name="email"> <input .../> </CheckField>
 *     <CheckSummary check={check} />
 *     <button disabled={busy}>Send</button>   // never disabled for missing data
 *
 * run() must be called synchronously inside the tap: iOS Safari only opens the
 * keyboard for a focus() made during the user gesture.
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from "react";

export interface CheckRule {
  /** Matches the `name` of the CheckField (or bind) around the item. */
  name: string;
  /** True when the item is complete and valid. */
  ok: boolean;
  /** Shown right under the item. Short, plain, says what to do. */
  message: string;
  /** Short name for the "N items left" summary. Defaults to `name`. */
  label?: string;
}

export interface CheckFeature {
  /** Call first in the submit handler. False = something is missing. */
  run: () => boolean;
  /** Hide all messages (after a successful submit or when a dialog reopens). */
  reset: () => void;
  /** Message to show for an item right now, or null. */
  errorFor: (name: string) => string | null;
  /** Items to list in the summary; empty until the first failed submit. */
  shown: CheckRule[];
  /** Spread on an existing container when an extra wrapper would break layout. */
  bind: (name: string) => { "data-check-item": string; style?: CSSProperties };
  messageId: (name: string) => string;
}

const RED = "#dc2626";
const GAP = 16;

const TYPING =
  'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="button"]):not([type="submit"]):not([type="range"]):not([type="color"]), textarea, [contenteditable="true"]';
const CONTROL = `${TYPING}, select, button, input:not([type="hidden"]), canvas, [tabindex]`;

/** Put data-check-focus on the input to fill when a toggle comes before it. */
const MARKED = "[data-check-focus]";

export function missingRules(rules: readonly CheckRule[]): CheckRule[] {
  return rules.filter((rule) => !rule.ok);
}

/** "1 item left: signature" / "2 items left: signature, driver's license" */
export function checkSummary(rules: readonly CheckRule[], lang: "en" | "es" = "en"): string | null {
  if (rules.length === 0) return null;
  // A long list is unreadable on a phone: name the first three.
  const all = rules.map((rule) => rule.label ?? rule.name);
  const names =
    all.length > 5
      ? `${all.slice(0, 3).join(", ")} ${lang === "es" ? "y" : "and"} ${all.length - 3} ${lang === "es" ? "más" : "more"}`
      : all.join(", ");
  if (lang === "es") {
    return `${rules.length === 1 ? "Falta 1 dato" : `Faltan ${rules.length} datos`}: ${names}`;
  }
  return `${rules.length} ${rules.length === 1 ? "item" : "items"} left: ${names}`;
}

/** Height covered by a fixed/sticky bar at the top of the screen. */
export function stickyHeaderHeight(item: Element): number {
  if (item.closest('[role="dialog"], [role="alertdialog"]')) return 0;
  let covered = 0;
  for (const bar of document.querySelectorAll<HTMLElement>("header, nav, [data-sticky-header]")) {
    if (bar.contains(item)) continue;
    const position = window.getComputedStyle(bar).position;
    if (position !== "sticky" && position !== "fixed") continue;
    const rect = bar.getBoundingClientRect();
    // Skip side menus, bottom bars and closed full-screen menus.
    if (rect.height === 0 || rect.height > window.innerHeight / 3) continue;
    if (rect.width < window.innerWidth / 2 || rect.top > window.innerHeight / 3) continue;
    covered = Math.max(covered, rect.top > 0 ? rect.top + rect.height : rect.height);
  }
  return covered;
}

function usable(el: HTMLElement): boolean {
  return !(el as HTMLInputElement).disabled && el.getAttribute("aria-hidden") !== "true" && el.tabIndex >= -1;
}

/** Scrolls to an item and focuses it. Must run inside the tap (see above). */
export function goToItem(item: HTMLElement): void {
  const header = stickyHeaderHeight(item);
  const previousMargin = item.style.scrollMarginTop;
  item.style.scrollMarginTop = `${header + GAP}px`;
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  // scrollIntoView (not window.scrollTo) so it also works inside dialogs.
  item.scrollIntoView?.({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });

  const marked = item.querySelector<HTMLElement>(MARKED);
  const controls = (marked ? [marked] : [item, ...item.querySelectorAll<HTMLElement>(CONTROL)]).filter(
    (el) => el.matches(CONTROL) && usable(el),
  );
  const invalidTyping = controls.find((el) => el.matches(TYPING));
  const typing = !!invalidTyping && controls[0] === invalidTyping;
  let target: HTMLElement | undefined = typing ? invalidTyping : controls[0];
  if (!target) {
    item.tabIndex = -1;
    target = item;
  }
  // Typing fields open the keyboard. Checkboxes, pickers, uploads and
  // signature pads only get focus for screen readers. preventScroll keeps ours.
  target.focus({ preventScroll: true });
  if (document.activeElement !== target) {
    // A signature canvas takes no focus by itself: focus the item instead.
    item.tabIndex = -1;
    item.focus({ preventScroll: true });
  }

  // iOS Safari pans the page by itself when the keyboard opens and can leave
  // the field under the sticky header. Put it back once the keyboard is up.
  const viewport = window.visualViewport;
  const settle = () => {
    viewport?.removeEventListener("resize", settle);
    if (item.getBoundingClientRect().top < header) {
      item.scrollIntoView?.({ behavior: "auto", block: "start" });
    }
  };
  if (viewport && typing) viewport.addEventListener("resize", settle);
  window.setTimeout(() => {
    viewport?.removeEventListener("resize", settle);
    item.style.scrollMarginTop = previousMargin;
  }, 1500);
}

const BOX = 'form, [role="dialog"], [role="alertdialog"]';

/**
 * noValidate turns off the browser's own checks. These two no rule can see: a
 * half-filled date or a number like "1e" reads as empty, and an optional email
 * with a typo reads as filled. Returns the first such input of the form.
 */
function firstMistyped(items: readonly HTMLElement[]): HTMLInputElement | undefined {
  const boxes = new Set(items.map((item) => item.closest(BOX) ?? item));
  for (const box of boxes) {
    for (const input of box.querySelectorAll<HTMLInputElement>("input")) {
      if (input.disabled || input.readOnly || input.getClientRects().length === 0) continue;
      if (input.validity?.badInput || input.validity?.typeMismatch) return input;
    }
  }
  return undefined;
}

export function useCheckFeature(rules: readonly CheckRule[]): CheckFeature {
  const scope = useId();
  // Items that failed on the last tap. Only these show a message, so a field
  // the person has not reached yet (or a new conditional one) stays quiet.
  const [flagged, setFlagged] = useState<readonly string[]>([]);
  const latest = useRef(rules);
  latest.current = rules;

  const run = useCallback(() => {
    const missing = missingRules(latest.current);
    setFlagged(missing.map((rule) => rule.name));
    if (missing.length === 0) {
      const own = [...document.querySelectorAll<HTMLElement>("[data-check-item]")].filter((el) =>
        el.getAttribute("data-check-item")?.startsWith(scope),
      );
      const mistyped = firstMistyped(own);
      if (!mistyped) return true;
      goToItem(mistyped);
      // The browser says what is wrong, in the phone's language.
      mistyped.reportValidity();
      return false;
    }
    const wanted = new Set(missing.map((rule) => `${scope}${rule.name}`));
    // querySelectorAll returns page order, so the first match is the top one.
    // A form drawn twice (phone sheet + desktop column) has a hidden copy: skip it.
    const items = [...document.querySelectorAll<HTMLElement>("[data-check-item]")].filter((el) =>
      wanted.has(el.getAttribute("data-check-item") ?? ""),
    );
    const first = items.find((el) => el.getClientRects().length > 0) ?? items[0];
    if (first) goToItem(first);
    return false;
  }, [scope]);

  const reset = useCallback(() => setFlagged([]), []);

  const shown = rules.filter((rule) => !rule.ok && flagged.includes(rule.name));
  const errorFor = (name: string) => shown.find((rule) => rule.name === name)?.message ?? null;

  return {
    run,
    reset,
    errorFor,
    shown,
    messageId: (name) => `check-${scope}-${name}`.replace(/[^a-zA-Z0-9_-]/g, "_"),
    bind: (name) => ({
      "data-check-item": `${scope}${name}`,
      ...(errorFor(name)
        ? { style: { outline: `2px solid ${RED}`, outlineOffset: 4, borderRadius: 6 } }
        : {}),
    }),
  };
}

interface PartProps {
  check: CheckFeature;
  name: string;
  /** Use on dark backgrounds so the message stays readable. */
  onDark?: boolean | undefined;
}

/** Message under an item. Use together with bind(); CheckField includes it. */
export function CheckMessage({ check, name, onDark }: PartProps) {
  const error = check.errorFor(name);
  if (!error) return null;
  return (
    <p
      id={check.messageId(name)}
      data-check-message={name}
      style={{ margin: "8px 0 0", fontSize: 15, lineHeight: 1.4, fontWeight: 500, color: onDark ? "#fecaca" : "#b91c1c" }}
    >
      {error}
    </p>
  );
}

/** Wraps one item: red outline, message, and the scroll/focus target. */
export function CheckField({
  check,
  name,
  onDark,
  children,
  style,
  ...rest
}: PartProps & { children: ReactNode } & Omit<HTMLAttributes<HTMLDivElement>, "children">) {
  const ref = useRef<HTMLDivElement>(null);
  const error = check.errorFor(name);
  const messageId = check.messageId(name);
  // Tie the message to the control for screen readers.
  useEffect(() => {
    const control = ref.current?.querySelector<HTMLElement>(MARKED) ?? ref.current?.querySelector<HTMLElement>(CONTROL);
    if (!control || !error) return;
    const describedBy = control.getAttribute("aria-describedby");
    const invalid = control.getAttribute("aria-invalid");
    control.setAttribute("aria-describedby", describedBy ? `${describedBy} ${messageId}` : messageId);
    control.setAttribute("aria-invalid", "true");
    return () => {
      if (describedBy) control.setAttribute("aria-describedby", describedBy);
      else control.removeAttribute("aria-describedby");
      if (invalid) control.setAttribute("aria-invalid", invalid);
      else control.removeAttribute("aria-invalid");
    };
  }, [error, messageId]);
  const bound = check.bind(name);
  return (
    <div {...rest} ref={ref} data-check-item={bound["data-check-item"]} style={{ ...style, ...bound.style }}>
      {children}
      <CheckMessage check={check} name={name} onDark={onDark} />
    </div>
  );
}

/** "2 items left: ..." Place it right above the submit button. */
export function CheckSummary({
  check,
  lang = "en",
  onDark,
  className,
}: {
  check: CheckFeature;
  lang?: "en" | "es";
  onDark?: boolean | undefined;
  className?: string | undefined;
}) {
  const text = checkSummary(check.shown, lang);
  return (
    <div role="status" aria-live="polite" className={className}>
      {text && (
        <p
          data-check-summary=""
          style={{
            margin: "0 0 12px",
            padding: "10px 12px",
            border: `1px solid ${RED}`,
            borderRadius: 6,
            fontSize: 15,
            lineHeight: 1.4,
            textAlign: "left",
            color: onDark ? "#fecaca" : "#b91c1c",
            background: onDark ? "rgba(220,38,38,0.18)" : "#fef2f2",
          }}
        >
          {text}
        </p>
      )}
    </div>
  );
}
