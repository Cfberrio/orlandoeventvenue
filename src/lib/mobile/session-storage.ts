// Where the app keeps sign-in sessions on the phone.
//
// Copied from DR (Trellis-reusable) for OEV Ops, 2026-11-30.
//
// Inside the native app, a WKWebView's localStorage is website data: iOS can
// purge it under storage pressure while the app stays installed, which signs
// the person out and silently stops their pushes. @capacitor/preferences is
// native app storage (UserDefaults on iOS, SharedPreferences on Android) and
// only goes away when the app is deleted. On the website nothing changes: the
// Supabase clients keep plain localStorage.
//
// Native storage is the ONLY place a session is written. There is no fallback
// copy: two stores that can disagree is how a signed-out session or an already
// rotated refresh token comes back. A native write or delete that fails
// rejects, so supabase-js reports the failure instead of a sign-out that did
// not happen. (signOut() also revokes the session server-side before it
// touches storage.)
//
// Sessions saved by an older build still sit in localStorage; the first read
// moves them over, so updating the app never signs anyone out.
//
// No I/O at module load (SSR on Cloudflare Workers): the plugin is imported on
// first use only.

import { isNativePlatform } from "./platform";

/** The slice of @capacitor/preferences this module calls. */
export type PreferencesLike = {
  get(o: { key: string }): Promise<{ value: string | null }>;
  set(o: { key: string; value: string }): Promise<void>;
  remove(o: { key: string }): Promise<void>;
};

/** Synchronous key/value store: localStorage in the app, a fake in tests. */
export type LegacyStore = Pick<Storage, "getItem" | "removeItem">;

/** The async storage interface supabase-js accepts for `auth.storage`. */
export type AsyncAuthStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

// Wrapped: a Capacitor plugin is a Proxy that answers `then`, so it must never
// be the value a promise resolves to.
const loadPreferences = (): Promise<{ plugin: PreferencesLike }> =>
  import("@capacitor/preferences").then((m) => ({
    plugin: m.Preferences as unknown as PreferencesLike,
  }));

export function createNativeAuthStorage(deps: {
  legacy: LegacyStore;
  loadPlugin?: () => Promise<{ plugin: PreferencesLike }>;
}): AsyncAuthStorage {
  const { legacy } = deps;
  const load = deps.loadPlugin ?? loadPreferences;
  // Kept WRAPPED as { plugin }: a Capacitor plugin is a Proxy that answers
  // `then`, so a promise resolved with the plugin itself never settles (the
  // app then waits forever for its session and stays on the launch screen).
  let pending: Promise<{ plugin: PreferencesLike }> | undefined;
  const prefs = () => {
    pending ??= load();
    // A failed load is retried on the next call instead of being cached.
    pending.catch(() => (pending = undefined));
    return pending;
  };

  const legacyGet = (key: string) => {
    try {
      return legacy.getItem(key);
    } catch {
      return null;
    }
  };
  const legacyRemove = (key: string) => {
    try {
      legacy.removeItem(key);
    } catch {
      // Unreadable storage: nothing left there to restore from either.
    }
  };

  // One operation at a time per key, in call order: a sign-out can never
  // interleave with the move of an old session (which would write it back).
  const chains = new Map<string, Promise<unknown>>();
  const serial = <T>(key: string, op: () => Promise<T>): Promise<T> => {
    const run = (chains.get(key) ?? Promise.resolve()).then(op, op);
    chains.set(
      key,
      run.catch(() => undefined),
    );
    return run;
  };

  return {
    getItem: (key) =>
      serial(key, async () => {
        const { plugin: p } = await prefs();
        const { value } = await p.get({ key });
        if (value !== null) return value;
        const old = legacyGet(key);
        if (old === null) return null;
        await p.set({ key, value: old });
        legacyRemove(key);
        return old;
      }),

    setItem: (key, value) =>
      serial(key, async () => {
        await (await prefs()).plugin.set({ key, value });
        // A leftover from an older build must not outlive the newer session.
        legacyRemove(key);
      }),

    removeItem: (key) =>
      serial(key, async () => {
        legacyRemove(key);
        await (await prefs()).plugin.remove({ key });
      }),
  };
}

let nativeStorage: AsyncAuthStorage | undefined;

/**
 * `auth.storage` for a browser Supabase client: native app storage inside the
 * app, localStorage on the website, nothing during SSR. Every client shares
 * one native store; their storageKeys keep the sessions apart.
 */
export function authStorage(): AsyncAuthStorage | Storage | undefined {
  if (typeof window === "undefined") return undefined;
  if (!isNativePlatform()) return localStorage;
  nativeStorage ??= createNativeAuthStorage({ legacy: localStorage });
  return nativeStorage;
}
