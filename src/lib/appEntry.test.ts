import { describe, expect, it, vi } from "vitest";
import { APP_HOMES, decideAppRole, ROLE_HOME } from "./appEntry";

describe("decideAppRole", () => {
  it("admin wins over staff", () => {
    expect(decideAppRole({ admin: true, staff: true })).toBe("admin");
  });

  it("staff only opens the staff side", () => {
    expect(decideAppRole({ admin: false, staff: true })).toBe("staff");
  });

  it("no access gives null", () => {
    expect(decideAppRole({ admin: false, staff: false })).toBeNull();
  });

  it("each role has a home", () => {
    expect(ROLE_HOME).toEqual({ admin: "/admin/dashboard", staff: "/staff" });
  });

  it("the app opens the phone pipeline for the office; the web keeps the dashboard", () => {
    expect(APP_HOMES).toEqual({ admin: "/admin/pipeline", staff: "/staff" });
  });
});

describe("probeAppRole", () => {
  it("throws on a lookup error instead of answering 'no access'", async () => {
    vi.resetModules();
    vi.doMock("@/integrations/supabase/client", () => ({
      supabase: {
        rpc: async () => ({ data: null, error: { message: "network" } }),
        from: () => ({
          select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
        }),
      },
    }));
    const { probeAppRole, resolveAppRole } = await import("./appEntry");
    await expect(probeAppRole("u1")).rejects.toBeTruthy();
    await expect(resolveAppRole("u1")).rejects.toBeTruthy();
    vi.doUnmock("@/integrations/supabase/client");
  });

  it("reads admin from has_role('admin'), never is_admin_or_staff", async () => {
    vi.resetModules();
    const calls: Array<[string, unknown]> = [];
    vi.doMock("@/integrations/supabase/client", () => ({
      supabase: {
        rpc: async (fn: string, args: unknown) => {
          calls.push([fn, args]);
          return { data: true, error: null };
        },
        from: () => ({
          select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "s1" }, error: null }) }) }) }),
        }),
      },
    }));
    const { resolveAppRole } = await import("./appEntry");
    expect(await resolveAppRole("u1")).toBe("admin");
    expect(calls).toEqual([["has_role", { _user_id: "u1", _role: "admin" }]]);
    vi.doUnmock("@/integrations/supabase/client");
  });
});
