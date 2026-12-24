// Where the app is running: the website, or the Capacitor shell on iOS/Android.
//
// Copied from DR (Trellis-reusable) for OEV Ops, 2026-11-30.
//
// Reads the `Capacitor` global instead of importing @capacitor/core. The native
// shell injects that global before any page script runs, so detection works
// from the first line of app code, and the website and the SSR worker never
// load Capacitor at all (no module-load side effects on Cloudflare Workers).

export type Platform = "web" | "ios" | "android";

/** The slice of the injected `window.Capacitor` bridge this module reads. */
export type CapacitorGlobal = {
  getPlatform?: () => string;
  isNativePlatform?: () => boolean;
};

export function resolvePlatform(cap: CapacitorGlobal | undefined | null): Platform {
  if (!cap || typeof cap.getPlatform !== "function") return "web";
  const p = cap.getPlatform();
  if (p === "ios" || p === "android") return p;
  return "web";
}

function capacitorGlobal(): CapacitorGlobal | undefined {
  if (typeof globalThis === "undefined") return undefined;
  return (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
}

export function getPlatform(): Platform {
  return resolvePlatform(capacitorGlobal());
}

/** True inside the iOS/Android app, false on the website and during SSR. */
export function isNativePlatform(): boolean {
  return getPlatform() !== "web";
}

export function isIOS(): boolean {
  return getPlatform() === "ios";
}

export function isAndroid(): boolean {
  return getPlatform() === "android";
}

/** The Android web view ignores blob downloads without an error, so exports say so instead. */
export const ANDROID_NO_CSV =
  "CSV files can't be saved from the Android app. Open orlandoeventvenue.org in a browser to export.";
