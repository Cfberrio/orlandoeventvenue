// Messages between the page and the iOS shell (ios/App/App/SceneDelegate.swift).
// Pattern copied from DR's native-shell.ts, OEV names: the shell listens on
// `window.webkit.messageHandlers.oevReady` and publishes `window.OEVNative`
// before any page script runs. On the website neither exists and every call
// here is a no-op.

type IosPort = {
  webkit?: { messageHandlers?: Partial<Record<"oevReady" | "oevScrollTop", { postMessage(message: unknown): void }>> };
};

/** What the shell publishes as `window.OEVNative`. */
type NativeInfo = { apnsEnvironment?: unknown };

/** A real route has rendered: the shell lifts its launch cover. */
export function notifyNativeReady(g: unknown = globalThis): void {
  (g as IosPort).webkit?.messageHandlers?.oevReady?.postMessage(true);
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
