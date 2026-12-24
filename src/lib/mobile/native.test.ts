import { describe, expect, it, vi } from "vitest";
import vite from "../../../vite.config.ts?raw";
import nativeClient from "../../integrations/supabase/native-client.ts?raw";
import cap from "../../../capacitor.config.ts?raw";
import infoPlist from "../../../ios/App/App/Info.plist?raw";
import { readFileSync } from "fs";
import indexHtml from "../../../index.html?raw";
import { isAllowedNativePath } from "./nativeRoutes";
import { apnsEnvironment, notifyNativeReady } from "./native-shell";

// Vitest blanks .css imports, ?raw included.
const indexCss = readFileSync("src/index.css", "utf8");

describe("native route guard (OEV Ops app)", () => {
  it("allows the team side only", () => {
    for (const p of ["/app", "/admin/pipeline", "/admin/bookings/123", "/staff", "/staff/bookings/1", "/ADMIN/dashboard"]) {
      expect(isAllowedNativePath(p), p).toBe(true);
    }
    for (const p of ["/", "/book", "/auth", "/staff/login", "/pricing", "/apple", "/administrator", "/staffing"]) {
      expect(isAllowedNativePath(p), p).toBe(false);
    }
  });
});

describe("native shell bridge", () => {
  it("posts oevReady only when the shell is there", () => {
    const postMessage = vi.fn();
    notifyNativeReady({ webkit: { messageHandlers: { oevReady: { postMessage } } } });
    expect(postMessage).toHaveBeenCalledWith(true);
    expect(() => notifyNativeReady({})).not.toThrow();
  });

  it("reads the APNs environment the shell published, nothing else", () => {
    expect(apnsEnvironment({ OEVNative: { apnsEnvironment: "production" } })).toBe("production");
    expect(apnsEnvironment({ OEVNative: { apnsEnvironment: "development" } })).toBe("development");
    expect(apnsEnvironment({ OEVNative: { apnsEnvironment: "staging" } })).toBeNull();
    expect(apnsEnvironment({})).toBeNull();
  });
});

describe("mobile build wiring", () => {
  it("swaps the generated client for the native one, exact path, mobile only", () => {
    expect(vite).toContain("find: /^@\\/integrations\\/supabase\\/client$/");
    expect(vite).toContain("native-client.ts");
    expect(vite).toMatch(/isMobileBuild\s*\?\s*\[/);
    expect(vite).toContain('outDir: "dist-mobile"');
  });

  it("the native client keeps sessions in app storage and never imports the generated client", () => {
    expect(nativeClient).toContain("storage: authStorage()");
    expect(nativeClient).not.toMatch(/from ["']@\/integrations\/supabase\/client["']/);
    expect(nativeClient).not.toContain("brokeredPreviewStorage");
  });

  it("capacitor ships the bundled build for com.trellis.oev", () => {
    expect(cap).toContain('appId: "com.trellis.oev"');
    expect(cap).toContain('webDir: "dist-mobile"');
    expect(cap).not.toMatch(/server:\s*\{\s*url:\s*["']http/);
  });

  it("the iOS app can open the camera and library (cleaning report photos/videos)", () => {
    for (const key of ["NSCameraUsageDescription", "NSMicrophoneUsageDescription", "NSPhotoLibraryUsageDescription"]) {
      expect(infoPlist).toContain(`<key>${key}</key>`);
    }
  });

  it("the public site keeps its viewport; only the mobile build adds viewport-fit=cover", () => {
    expect(indexHtml).not.toContain("viewport-fit=cover");
    expect(vite).toContain("viewport-fit=cover");
  });

  it("only the mobile build blocks page zoom (focused fields, pinch)", () => {
    expect(indexHtml).not.toContain("maximum-scale");
    expect(indexHtml).not.toContain("user-scalable");
    expect(vite).toContain("maximum-scale=1.0, user-scalable=no");
    // html.replace does nothing if the tag it looks for is reworded.
    const target = vite.match(/html\.replace\(\s*'([^']+)'/)?.[1];
    expect(target).toBeTruthy();
    expect(indexHtml).toContain(target);
    // iPhone build only: Android keeps the site viewport (android.test.ts).
    expect(vite).toMatch(/isMobileBuild && !isAndroidBuild && \{\s*name: "oev-mobile-viewport"/);
  });

  it("no stylesheet waits for Google Fonts, in the app or the site", () => {
    // A stalled font server left the iPhone app on a blank screen. index.html
    // loads the fonts on the side for both builds.
    expect(indexCss).not.toMatch(/@import/);
    const outsideNoscript = indexHtml.replace(/<noscript>[\s\S]*?<\/noscript>/g, "");
    const fontLinks = outsideNoscript.match(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^>]*>/g) ?? [];
    expect(fontLinks).toHaveLength(1);
    expect(fontLinks[0]).toContain('media="print"');
    expect(fontLinks[0]).toContain("onload=\"this.media='all'\"");
  });
});
