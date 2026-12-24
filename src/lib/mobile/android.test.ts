import { afterEach, describe, expect, it, vi } from "vitest";
import cap from "../../../capacitor.config.ts?raw";
import vite from "../../../vite.config.ts?raw";
import pkg from "../../../package.json?raw";
import { readFileSync } from "fs";
import { decideBack, hasOpenDialog, mayLeave } from "./back-button";
import { androidPushReady, barChromeFor, notifyNativeReady } from "./native-shell";
import { openBlankTab } from "./openTab";

const activity = readFileSync("android/app/src/main/java/com/trellis/oev/MainActivity.java", "utf8");
const gradle = readFileSync("android/app/build.gradle", "utf8");
const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
const fcm = readFileSync("supabase/functions/_shared/fcm.ts", "utf8");

const ROOTS = ["/app", "/admin/pipeline", "/staff"];
const base = { canGoBack: true, dialogOpen: false, pageBack: "none" as const };

describe("Android Back button", () => {
  it("closes a dialog first, leaves from a home screen, else goes back", () => {
    expect(decideBack({ ...base, pathname: "/staff", dialogOpen: true }, ROOTS)).toEqual({ action: "close-dialog" });
    for (const p of ROOTS) expect(decideBack({ ...base, pathname: p }, ROOTS)).toEqual({ action: "minimize" });
    expect(decideBack({ ...base, pathname: "/admin/bookings/1" }, ROOTS)).toEqual({ action: "history-back" });
  });

  it("goes to the side's home when a push opened the screen directly", () => {
    expect(decideBack({ ...base, canGoBack: false, pathname: "/staff/bookings/1" }, ROOTS)).toEqual({
      action: "navigate",
      to: "/staff",
    });
    // /app sends a signed-in office account to its pipeline.
    expect(decideBack({ ...base, canGoBack: false, pathname: "/admin/bookings/1" }, ROOTS)).toEqual({
      action: "navigate",
      to: "/app",
    });
  });
});

describe("Android Back: menus and unsaved forms", () => {
  afterEach(() => { document.body.innerHTML = ""; });

  it("an open menu or select counts as something to close first", () => {
    for (const role of ["dialog", "alertdialog", "menu", "listbox"]) {
      document.body.innerHTML = `<div role="${role}" data-state="open"></div>`;
      expect(hasOpenDialog(), role).toBe(true);
      document.body.innerHTML = `<div role="${role}" data-state="closed"></div>`;
      expect(hasOpenDialog(), role).toBe(false);
    }
  });

  it("asks before leaving a form that saves nothing until submitted", () => {
    const ask = vi.fn(() => false);
    expect(mayLeave(document, ask)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    document.body.innerHTML = '<div data-confirm-leave="Leave?"></div>';
    expect(mayLeave(document, ask)).toBe(false);
    expect(ask).toHaveBeenCalledWith("Leave?");
    expect(mayLeave(document, () => true)).toBe(true);
  });
});

describe("Android shell bridge", () => {
  it("reports ready and reads the Firebase flag", () => {
    const postMessage = vi.fn();
    notifyNativeReady({ oevNative: { postMessage } });
    expect(postMessage).toHaveBeenCalledWith("ready");
    expect(androidPushReady({ OEVNative: { pushReady: true } })).toBe(true);
    expect(androidPushReady({ OEVNative: {} })).toBe(false);
    expect(androidPushReady({})).toBe(false);
  });

  it("picks the first solid background and the icon tone", () => {
    expect(barChromeFor(["rgba(0, 0, 0, 0)", "rgb(255, 255, 255)"])).toEqual({ color: "#ffffff", darkIcons: true });
    expect(barChromeFor(["rgb(2, 132, 199)"])).toEqual({ color: "#0284c7", darkIcons: false });
    expect(barChromeFor([])).toEqual({ color: "#ffffff", darkIcons: true });
  });

  it("page, shell and sender use the same names", () => {
    expect(activity).toContain('"oevNative"');
    expect(activity).toContain("window.OEVNative=");
    expect(activity).toContain("oev-boot-canvas");
    const channel = /BOOKINGS_CHANNEL_ID = "(\w+)"/.exec(activity)?.[1];
    expect(channel).toBeTruthy();
    expect(fcm).toContain(`FCM_CHANNEL_ID = "${channel}"`);
    expect(manifest).toContain(`android:value="${channel}"`);
  });
});

describe("Android build wiring", () => {
  it("ships com.trellis.oev, bundled, without viewport-fit=cover, session never backed up", () => {
    expect(gradle).toContain('applicationId "com.trellis.oev"');
    expect(cap).toContain('appId: "com.trellis.oev"');
    expect(vite).toContain("isMobileBuild && !isAndroidBuild && {");
    expect(pkg).toContain("OEV_MOBILE_PLATFORM=android vite build");
    expect(manifest).toContain('android:allowBackup="false"');
  });
});

describe("openBlankTab", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("opens nothing in the app: Android would load the blank page over it", () => {
    const open = vi.fn(() => ({}));
    vi.stubGlobal("window", { open });
    vi.stubGlobal("Capacitor", { getPlatform: () => "android" });
    expect(openBlankTab()).toBeNull();
    expect(open).not.toHaveBeenCalled();
    vi.stubGlobal("Capacitor", undefined);
    expect(openBlankTab()).not.toBeNull();
  });
});
