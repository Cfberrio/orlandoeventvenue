// Messages between the page and the app shell. iOS: ios/App/App/SceneDelegate.swift.
// Android: android/app/src/main/java/com/trellis/oev/MainActivity.java, which
// injects `window.oevNative` for the app's own origin and takes strings.
// Pattern copied from DR's native-shell.ts, OEV names: the shell listens on
// `window.webkit.messageHandlers.oevReady` and publishes `window.OEVNative`
// before any page script runs. On the website neither exists and every call
// here is a no-op.

type IosPort = {
  webkit?: { messageHandlers?: Partial<Record<"oevReady" | "oevScrollTop", { postMessage(message: unknown): void }>> };
};

/** What the shell publishes as `window.OEVNative`. */
type NativeInfo = { apnsEnvironment?: unknown; pushReady?: unknown };

type AndroidPort = { oevNative?: { postMessage(message: string): void } };

/** A real route has rendered: the shell lifts its launch cover. */
export function notifyNativeReady(g: unknown = globalThis): void {
  (g as IosPort).webkit?.messageHandlers?.oevReady?.postMessage(true);
  (g as AndroidPort).oevNative?.postMessage("ready");
}

/**
 * Show the top of the page, clear of the status bar. The shell insets the web
 * view's scroll view (contentInset "always"), so the top sits at a negative
 * offset that window.scrollTo cannot reach: (0, 0) hides the menu behind the
 * clock. The shell scrolls; a shell without the handler gets the old behavior.
 */
export function scrollNativeToTop(g: unknown = globalThis): void {
  const shell = (g as IosPort).webkit?.messageHandlers?.oevScrollTop;
  if (shell) shell.postMessage(true);
  else window.scrollTo(0, 0);
}

/**
 * APNs environment of this build, read by the shell from the provisioning
 * profile ("development" for Xcode runs, "production" for TestFlight / App
 * Store). Sending a token to the wrong APNs host fails with BadDeviceToken,
 * so push registration is skipped when the shell did not say.
 */
export function apnsEnvironment(g: unknown = globalThis): "development" | "production" | null {
  const env = (g as { OEVNative?: NativeInfo }).OEVNative?.apnsEnvironment;
  return env === "development" || env === "production" ? env : null;
}

/**
 * Android: whether this build carries a Firebase config (google-services.json).
 * The shell checks at launch and publishes `OEVNative.pushReady`.
 */
export function androidPushReady(g: unknown = globalThis): boolean {
  return (g as { OEVNative?: NativeInfo }).OEVNative?.pushReady === true;
}

/** Android: the bands behind the status and navigation bars take this color. */
export function postBarChrome(chrome: { color: string; darkIcons: boolean }, g: unknown = globalThis): void {
  (g as AndroidPort).oevNative?.postMessage(JSON.stringify({ type: "chrome", ...chrome }));
}

/** `rgb(…)` / `rgba(…)`, as computed styles report it, or null when see-through or unreadable. */
export function parseRgb(css: string): [number, number, number] | null {
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+))?\s*\)$/.exec(css.trim());
  if (!m || (m[4] !== undefined && Number(m[4]) === 0)) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** The bars' color from the page backgrounds, innermost first. Light pages get dark icons. */
export function barChromeFor(layers: string[]): { color: string; darkIcons: boolean } {
  const rgb = layers.map(parseRgb).find((c) => c !== null) ?? [255, 255, 255];
  const [r, g, b] = rgb;
  const color = `#${rgb.map((n) => Math.min(255, n).toString(16).padStart(2, "0")).join("")}`;
  return { color, darkIcons: (r * 299 + g * 587 + b * 114) / 1000 > 150 };
}
