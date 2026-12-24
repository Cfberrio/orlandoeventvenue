// OEV Ops push, app side (phase 5b). Simplified from DR's push.ts +
// push-registration.ts + sign-out.ts (same rules, one app). iOS sends through
// APNs, Android through FCM:
//
//   attachPushListeners() at launch, before any sign-in: a tap that LAUNCHED
//     the app is held by the plugin until the first listener attaches.
//   enablePush()         after sign-in, from the app's own prompt card: asks
//     the OS only if undecided, then registers. Never at launch.
//   refreshPush()        each signed-in launch when already granted (tokens
//     can rotate).
//   retirePushForSignOut() before signOut: this phone stops getting the old
//     user's pushes. Time-boxed; if the server did not confirm, the device is
//     unregistered from APNs / FCM itself.
//
// The token's APNs environment comes from the shell (window.OEVNative). If the
// shell did not say, nothing is registered (a token on the wrong host fails
// with BadDeviceToken). FCM has a single endpoint, so Android is always filed
// as "production", and a build without a Firebase config never touches push
// (registering would throw inside Firebase). On the website every function is a no-op.

import { getPlatform } from "./platform";
import { androidPushReady, apnsEnvironment } from "./native-shell";

export const PUSH_APP_ID = "oev";
const TOKEN_KEY = "oev-push-token";
const RETIRE_TIMEOUT_MS = 3000;

export type PushPermission = "granted" | "denied" | "prompt" | "unavailable";

/** The slice of @capacitor/push-notifications used here; tests pass a fake. */
export type PushPluginLike = {
  checkPermissions(): Promise<{ receive: string }>;
  requestPermissions(): Promise<{ receive: string }>;
  register(): Promise<void>;
  unregister(): Promise<void>;
  addListener(event: string, cb: (payload: unknown) => void): Promise<{ remove(): Promise<void> }>;
};

/** What the push code needs from the Supabase client. */
export type PushRpcClient = {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

export type PushDeps = {
  client: PushRpcClient;
  /** Opens an in-app route (already validated). */
  navigate: (path: string) => void;
  isAllowedPath: (path: string) => boolean;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** Wrapped: a Capacitor plugin is a Proxy that answers `then`. */
  loadPlugin?: () => Promise<{ plugin: PushPluginLike }>;
  platform?: "web" | "ios" | "android";
  /** Android only: the build carries a Firebase config. */
  firebaseReady?: () => boolean;
  env?: () => "development" | "production" | null;
};

const loadPushPlugin = (): Promise<{ plugin: PushPluginLike }> =>
  import("@capacitor/push-notifications").then((m) => ({
    plugin: m.PushNotifications as unknown as PushPluginLike,
  }));

function toPermission(receive: string): PushPermission {
  if (receive === "granted" || receive === "denied") return receive;
  return "prompt";
}

/** The in-app route a tapped notification asks for, or null. */
export function tappedPath(action: unknown, isAllowed: (p: string) => boolean): string | null {
  const a = (action && typeof action === "object" ? action : {}) as { notification?: { data?: unknown } };
  const data = (a.notification?.data && typeof a.notification.data === "object" ? a.notification.data : {}) as {
    path?: unknown;
  };
  const path = typeof data.path === "string" ? data.path : null;
  if (!path || path.includes("..") || !/^\/(admin|staff)(\/[A-Za-z0-9_-]+)*$/.test(path)) return null;
  return isAllowed(path) ? path : null;
}

export function createPush(deps: PushDeps) {
  const platform = deps.platform ?? getPlatform();
  const firebaseReady = deps.firebaseReady ?? (() => androidPushReady());
  const native = platform === "ios" || (platform === "android" && firebaseReady());
  const load = deps.loadPlugin ?? loadPushPlugin;
  const storage = deps.storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
  const env = deps.env ?? (() => (platform === "android" ? "production" : apnsEnvironment()));
  let listening = false;

  async function saveToken(token: string) {
    const environment = env();
    if (!environment) {
      console.warn("[push] shell did not report the APNs environment; token not registered");
      return;
    }
    const { error } = await deps.client.rpc("register_push_device", {
      p_app_id: PUSH_APP_ID,
      p_platform: platform,
      p_token: token,
      p_environment: environment,
    });
    if (error) {
      console.warn("[push] register_push_device failed:", error.message);
      return;
    }
    storage?.setItem(TOKEN_KEY, token);
  }

  return {
    async attachPushListeners(): Promise<void> {
      if (!native || listening) return;
      listening = true;
      try {
        const { plugin } = await load();
        await Promise.all([
          plugin.addListener("registration", (t) => {
            const value = (t as { value?: unknown })?.value;
            if (typeof value === "string" && value) void saveToken(value);
          }),
          plugin.addListener("registrationError", (e) => console.warn("[push] registration error", e)),
          plugin.addListener("pushNotificationActionPerformed", (a) => {
            const path = tappedPath(a, deps.isAllowedPath);
            if (path) deps.navigate(path);
          }),
        ]);
      } catch (err) {
        listening = false;
        console.warn("[push] listeners not attached", err);
      }
    },

    async permission(): Promise<PushPermission> {
      if (!native) return "unavailable";
      const { plugin } = await load();
      return toPermission((await plugin.checkPermissions()).receive);
    },

    /** From the prompt card's button: asks the OS (only if undecided), then registers. */
    async enablePush(): Promise<PushPermission> {
      if (!native) return "unavailable";
      const { plugin } = await load();
      let state = toPermission((await plugin.checkPermissions()).receive);
      if (state === "prompt") state = toPermission((await plugin.requestPermissions()).receive);
      if (state === "granted") await plugin.register();
      return state;
    },

    /** Signed-in launch with permission already granted: re-register (token may rotate). */
    async refreshPush(): Promise<void> {
      if (!native) return;
      const { plugin } = await load();
      if (toPermission((await plugin.checkPermissions()).receive) === "granted") await plugin.register();
    },

    /** Before signOut. Never throws; the caller signs out whatever happens. */
    async retirePushForSignOut(): Promise<void> {
      if (!native) return;
      const token = storage?.getItem(TOKEN_KEY);
      storage?.removeItem(TOKEN_KEY);
      let confirmed = false;
      if (token) {
        try {
          const call = Promise.resolve(
            deps.client.rpc("unregister_push_device", {
              p_app_id: PUSH_APP_ID,
              p_platform: platform,
              p_token: token,
              p_reason: "logout",
            }),
          );
          const timeout = new Promise<null>((res) => setTimeout(() => res(null), RETIRE_TIMEOUT_MS));
          const result = await Promise.race([call, timeout]);
          confirmed = !!result && !result.error;
        } catch {
          confirmed = false;
        }
      }
      if (!confirmed) {
        // The server could not retire it: stop delivery to this phone so
        // the old user's pushes cannot keep arriving. The next sign-in
        // registers again. Listeners stay attached.
        try {
          const { plugin } = await load();
          await plugin.unregister();
        } catch (err) {
          console.warn("[push] OS unregister failed", err);
        }
      }
    },
  };
}

export type OevPush = ReturnType<typeof createPush>;
