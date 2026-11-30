import { afterEach, expect, test } from "vitest";
import { getPlatform, isAndroid, isIOS, isNativePlatform, resolvePlatform } from "./platform";

const g = globalThis as { Capacitor?: unknown };
afterEach(() => {
  delete g.Capacitor;
});

test("no Capacitor bridge = web (website and SSR)", () => {
  expect(resolvePlatform(undefined)).toBe("web");
  expect(resolvePlatform(null)).toBe("web");
  expect(resolvePlatform({})).toBe("web");
  expect(getPlatform()).toBe("web");
  expect(isNativePlatform()).toBe(false);
});

test("reads the injected bridge on iOS and Android", () => {
  expect(resolvePlatform({ getPlatform: () => "ios" })).toBe("ios");
  expect(resolvePlatform({ getPlatform: () => "android" })).toBe("android");

  g.Capacitor = { getPlatform: () => "ios" };
  expect(getPlatform()).toBe("ios");
  expect(isIOS()).toBe(true);
  expect(isAndroid()).toBe(false);
  expect(isNativePlatform()).toBe(true);

  g.Capacitor = { getPlatform: () => "android" };
  expect(isAndroid()).toBe(true);
  expect(isNativePlatform()).toBe(true);
});

test("@capacitor/core loaded in a browser reports web, and so do unknown platforms", () => {
  expect(resolvePlatform({ getPlatform: () => "web", isNativePlatform: () => false })).toBe("web");
  expect(resolvePlatform({ getPlatform: () => "electron" })).toBe("web");
});
