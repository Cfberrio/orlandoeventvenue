import { describe, expect, test } from "vitest";
import { createNativeAuthStorage, type LegacyStore, type PreferencesLike } from "./session-storage";

function fakeLegacy(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  const store: LegacyStore = {
    getItem: (k) => m.get(k) ?? null,
    removeItem: (k) => void m.delete(k),
  };
  return { store, m };
}

function fakePrefs(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  const fail = { get: false, set: false, remove: false };
  const plugin: PreferencesLike = {
    get: async ({ key }) => {
      if (fail.get) throw new Error("get failed");
      return { value: m.get(key) ?? null };
    },
    set: async ({ key, value }) => {
      if (fail.set) throw new Error("set failed");
      m.set(key, value);
    },
    remove: async ({ key }) => {
      if (fail.remove) throw new Error("remove failed");
      m.delete(key);
    },
  };
  return { plugin, m, fail };
}

const K = "sb-parent-auth-token";

function setup(legacyInit: Record<string, string> = {}, prefsInit: Record<string, string> = {}) {
  const legacy = fakeLegacy(legacyInit);
  const prefs = fakePrefs(prefsInit);
  const s = createNativeAuthStorage({
    legacy: legacy.store,
    loadPlugin: async () => ({ plugin: prefs.plugin }),
  });
  return { legacy, prefs, s };
}

describe("createNativeAuthStorage", () => {
  test("stores and reads from native storage only", async () => {
    const { legacy, prefs, s } = setup();
    await s.setItem(K, "v1");
    expect(prefs.m.get(K)).toBe("v1");
    expect(legacy.m.has(K)).toBe(false);
    expect(await s.getItem(K)).toBe("v1");
  });

  test("moves a session saved by an older build out of localStorage", async () => {
    const { legacy, prefs, s } = setup({ [K]: "old-session" });
    expect(await s.getItem(K)).toBe("old-session");
    expect(prefs.m.get(K)).toBe("old-session");
    expect(legacy.m.has(K)).toBe(false);
  });

  test("native copy wins; a newer save clears the leftover", async () => {
    const { legacy, s } = setup({ [K]: "stale" }, { [K]: "fresh" });
    expect(await s.getItem(K)).toBe("fresh");
    await s.setItem(K, "newer");
    expect(legacy.m.has(K)).toBe(false);
  });

  test("a failed move keeps the old session in localStorage and rejects", async () => {
    const { legacy, prefs, s } = setup({ [K]: "old-session" });
    prefs.fail.set = true;
    await expect(s.getItem(K)).rejects.toThrow("set failed");
    expect(legacy.m.get(K)).toBe("old-session");
    prefs.fail.set = false;
    expect(await s.getItem(K)).toBe("old-session");
  });

  test("a failed write rejects and never lands anywhere else", async () => {
    const { legacy, prefs, s } = setup({}, { [K]: "current" });
    prefs.fail.set = true;
    await expect(s.setItem(K, "new")).rejects.toThrow("set failed");
    expect(legacy.m.size).toBe(0);
  });

  test("sign-out clears both copies", async () => {
    const { legacy, prefs, s } = setup({ [K]: "a" }, { [K]: "b" });
    await s.removeItem(K);
    expect(legacy.m.has(K)).toBe(false);
    expect(prefs.m.has(K)).toBe(false);
    expect(await s.getItem(K)).toBeNull();
  });

  test("a failed native delete is reported, not hidden", async () => {
    const { legacy, prefs, s } = setup({ [K]: "a" }, { [K]: "b" });
    prefs.fail.remove = true;
    await expect(s.removeItem(K)).rejects.toThrow("remove failed");
    // Nothing else can bring it back: the old-build copy is already gone.
    expect(legacy.m.has(K)).toBe(false);
  });

  test("sign-out during the move of an old session cannot write it back", async () => {
    const legacy = fakeLegacy({ [K]: "old-session" });
    const prefs = fakePrefs();
    let releaseSet!: () => void;
    const slow: PreferencesLike = {
      ...prefs.plugin,
      set: async (o) => {
        await new Promise<void>((r) => (releaseSet = r));
        await prefs.plugin.set(o);
      },
    };
    const s = createNativeAuthStorage({
      legacy: legacy.store,
      loadPlugin: async () => ({ plugin: slow }),
    });
    const read = s.getItem(K);
    const signOut = s.removeItem(K);
    await new Promise((r) => setTimeout(r, 0));
    releaseSet();
    expect(await read).toBe("old-session");
    await signOut;
    expect(prefs.m.has(K)).toBe(false);
    expect(legacy.m.has(K)).toBe(false);
    expect(await s.getItem(K)).toBeNull();
  });

  test("works with a Capacitor-style plugin that answers `then` (never settles)", async () => {
    const prefs = fakePrefs({ [K]: "v" });
    // Like registerPlugin's Proxy: every property is a method, including then.
    const thenable = new Proxy(prefs.plugin, {
      get(target, prop, receiver) {
        if (prop === "then") return () => {}; // never calls resolve/reject
        return Reflect.get(target, prop, receiver);
      },
    });
    const s = createNativeAuthStorage({
      legacy: fakeLegacy().store,
      loadPlugin: async () => ({ plugin: thenable }),
    });
    const result = await Promise.race([
      s.getItem(K),
      new Promise((r) => setTimeout(() => r("HUNG"), 200)),
    ]);
    expect(result).toBe("v");
    await s.setItem(K, "w");
    await s.removeItem(K);
    expect(prefs.m.has(K)).toBe(false);
  });

  test("retries loading the plugin after a failed load", async () => {
    const legacy = fakeLegacy();
    const prefs = fakePrefs({ [K]: "v" });
    let calls = 0;
    const s = createNativeAuthStorage({
      legacy: legacy.store,
      loadPlugin: async () => {
        calls += 1;
        if (calls === 1) throw new Error("first load fails");
        return { plugin: prefs.plugin };
      },
    });
    await expect(s.getItem(K)).rejects.toThrow("first load fails");
    expect(await s.getItem(K)).toBe("v");
  });
});
