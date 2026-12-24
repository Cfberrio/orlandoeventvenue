import { describe, expect, it, vi } from "vitest";
import { createPush, tappedPath, type PushPluginLike } from "./push";
import { isAllowedNativePath } from "./nativeRoutes";

function fakePlugin(receive = "granted") {
  const listeners: Record<string, (p: unknown) => void> = {};
  const plugin: PushPluginLike = {
    checkPermissions: vi.fn(async () => ({ receive })),
    requestPermissions: vi.fn(async () => ({ receive: "granted" })),
    register: vi.fn(async () => undefined),
    unregister: vi.fn(async () => undefined),
    addListener: vi.fn(async (event: string, cb: (p: unknown) => void) => {
      listeners[event] = cb;
      return { remove: async () => undefined };
    }),
  };
  return { plugin, listeners };
}

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

const setup = (opts: { receive?: string; env?: "development" | "production" | null; rpcError?: string | null; platform?: "web" | "ios" | "android"; firebaseReady?: boolean } = {}) => {
  const { plugin, listeners } = fakePlugin(opts.receive);
  const rpc = vi.fn(async () => ({ data: true, error: opts.rpcError ? { message: opts.rpcError } : null }));
  const navigate = vi.fn();
  const storage = memoryStorage();
  const push = createPush({
    client: { rpc },
    navigate,
    isAllowedPath: isAllowedNativePath,
    storage,
    platform: opts.platform ?? "ios",
    firebaseReady: () => opts.firebaseReady ?? true,
    env: () => (opts.env === undefined ? "production" : opts.env),
    loadPlugin: async () => ({ plugin }),
  });
  return { push, plugin, listeners, rpc, navigate, storage };
};

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("OEV push client", () => {
  it("registers the token with the shell's APNs environment", async () => {
    const { push, listeners, rpc, storage } = setup();
    await push.attachPushListeners();
    listeners.registration({ value: "abc123token" });
    await flush();
    expect(rpc).toHaveBeenCalledWith("register_push_device", {
      p_app_id: "oev",
      p_platform: "ios",
      p_token: "abc123token",
      p_environment: "production",
    });
    expect(storage.getItem("oev-push-token")).toBe("abc123token");
  });

  it("does not register when the shell did not report the environment", async () => {
    const { push, listeners, rpc } = setup({ env: null });
    await push.attachPushListeners();
    listeners.registration({ value: "abc123token" });
    await flush();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("asks the OS only when undecided, then registers", async () => {
    const undecided = setup({ receive: "prompt" });
    expect(await undecided.push.enablePush()).toBe("granted");
    expect(undecided.plugin.requestPermissions).toHaveBeenCalled();
    expect(undecided.plugin.register).toHaveBeenCalled();

    const denied = setup({ receive: "denied" });
    expect(await denied.push.enablePush()).toBe("denied");
    expect(denied.plugin.requestPermissions).not.toHaveBeenCalled();
    expect(denied.plugin.register).not.toHaveBeenCalled();
  });

  it("a tap opens only an allowed in-app route", async () => {
    const { push, listeners, navigate } = setup();
    await push.attachPushListeners();
    listeners.pushNotificationActionPerformed({ notification: { data: { path: "/staff/bookings/b-1" } } });
    listeners.pushNotificationActionPerformed({ notification: { data: { path: "https://evil.example" } } });
    listeners.pushNotificationActionPerformed({ notification: { data: { path: "/staff/login" } } });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith("/staff/bookings/b-1");
  });

  it("sign-out retires the token on the server; the OS keeps the registration", async () => {
    const { push, rpc, plugin, storage } = setup();
    storage.setItem("oev-push-token", "abc123token");
    await push.retirePushForSignOut();
    expect(rpc).toHaveBeenCalledWith("unregister_push_device", expect.objectContaining({ p_token: "abc123token" }));
    expect(plugin.unregister).not.toHaveBeenCalled();
    expect(storage.getItem("oev-push-token")).toBeNull();
  });

  it("sign-out unregisters from APNs when the server did not confirm", async () => {
    const failed = setup({ rpcError: "network" });
    failed.storage.setItem("oev-push-token", "abc123token");
    await failed.push.retirePushForSignOut();
    expect(failed.plugin.unregister).toHaveBeenCalled();

    const unknownToken = setup();
    await unknownToken.push.retirePushForSignOut();
    expect(unknownToken.plugin.unregister).toHaveBeenCalled();
  });

  it("is a no-op on the website", async () => {
    const plugin = fakePlugin().plugin;
    const rpc = vi.fn();
    const push = createPush({
      client: { rpc },
      navigate: vi.fn(),
      isAllowedPath: () => true,
      platform: "web",
      loadPlugin: async () => ({ plugin }),
    });
    await push.attachPushListeners();
    await push.retirePushForSignOut();
    expect(await push.permission()).toBe("unavailable");
    expect(plugin.addListener).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("tappedPath", () => {
  it("rejects traversal and non-app routes", () => {
    expect(tappedPath({ notification: { data: { path: "/admin/../auth" } } }, () => true)).toBeNull();
    expect(tappedPath({ notification: { data: { path: "/book" } } }, () => true)).toBeNull();
    expect(tappedPath({}, () => true)).toBeNull();
    expect(tappedPath({ notification: { data: { path: "/admin/pipeline" } } }, () => true)).toBe("/admin/pipeline");
  });
});

describe("OEV push client on Android", () => {
  it("files the FCM token as android / production without asking the shell for an APNs environment", async () => {
    const { push, listeners, rpc } = setup({ platform: "android", env: undefined });
    await push.attachPushListeners();
    listeners.registration({ value: "fcm-token-123" });
    await flush();
    expect(rpc).toHaveBeenCalledWith("register_push_device", {
      p_app_id: "oev",
      p_platform: "android",
      p_token: "fcm-token-123",
      p_environment: "production",
    });
    await push.retirePushForSignOut();
    expect(rpc).toHaveBeenLastCalledWith(
      "unregister_push_device",
      expect.objectContaining({ p_platform: "android", p_token: "fcm-token-123" }),
    );
  });

  it("never touches the plugin in a build without a Firebase config", async () => {
    const { push, plugin } = setup({ platform: "android", firebaseReady: false });
    await push.attachPushListeners();
    expect(await push.permission()).toBe("unavailable");
    expect(await push.enablePush()).toBe("unavailable");
    expect(plugin.addListener).not.toHaveBeenCalled();
    expect(plugin.register).not.toHaveBeenCalled();
  });
});
