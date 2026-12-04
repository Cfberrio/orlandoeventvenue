import { describe, it, expect, vi, beforeEach } from "vitest";

// Runs the reporter on a REAL supabase-js client with a stubbed network, so a
// detached rpc (the 11/30 bug) or a wrong payload fails here.
const calls = vi.hoisted(() => [] as Array<{ url: string; body: Record<string, unknown> }>);
const failNetwork = vi.hoisted(() => ({ on: false }));

vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? "null")) });
    if (failNetwork.on) throw new TypeError("Failed to fetch");
    return new Response(null, { status: 204 });
  };
  return {
    supabase: createClient("http://localhost:54321", "anon-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchStub as typeof fetch },
    }),
  };
});

import {
  MAX_GLOBAL_REPORTS_PER_LOAD,
  MAX_REPORTS_PER_LOAD,
  redact,
  installGlobalErrorReporting,
  reportClientError,
  resetErrorReporterForTests,
  shouldReport,
} from "./errorReporter";

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("reportClientError", () => {
  beforeEach(() => {
    calls.splice(0);
    failNetwork.on = false;
    resetErrorReporterForTests();
  });

  it("sends the error to log_client_error with source, message, path and stack", async () => {
    reportClientError("query", new Error("Cannot read properties of undefined (reading 'rest')"), "staff-bookings");
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("/rest/v1/rpc/log_client_error");
    expect(calls[0].body).toMatchObject({
      p_source: "query",
      p_message: "[staff-bookings] Cannot read properties of undefined (reading 'rest')",
      p_path: "/",
    });
    expect(String(calls[0].body.p_stack)).toContain("Error");
  });

  it("reports Supabase's plain-object errors by their message", async () => {
    reportClientError("mutation", { message: "violates check constraint", code: "23514" });
    await flush();
    expect(calls[0].body.p_message).toBe("violates check constraint");
  });

  it("reports each distinct error once per page load", async () => {
    for (let i = 0; i < 5; i++) reportClientError("window", new Error("same"));
    await flush();
    expect(calls).toHaveLength(1);
  });

  it("stops after the per-load cap so a render loop cannot flood the table", async () => {
    for (let i = 0; i < MAX_REPORTS_PER_LOAD + 10; i++) reportClientError("query", new Error(`e${i}`));
    await flush();
    expect(calls).toHaveLength(MAX_REPORTS_PER_LOAD);
  });

  it("third-party window noise cannot use up the slots a query failure needs", async () => {
    for (let i = 0; i < 30; i++) reportClientError("window", new Error(`noise${i}`));
    reportClientError("query", new Error("real failure"), "staff-bookings");
    await flush();
    expect(calls.filter((c) => c.body.p_source === "window")).toHaveLength(MAX_GLOBAL_REPORTS_PER_LOAD);
    expect(calls.some((c) => c.body.p_message === "[staff-bookings] real failure")).toBe(true);
  });

  it("removes emails, ids, invoice numbers and tokens before sending", async () => {
    expect(redact("no user ana.b+1@gmail.com for OEV-AB12CD / INV-402312")).toBe("no user <email> for OEV-:n / INV-:n");
    expect(redact("/staff/bookings/0f8fad5b-d9cb-469f-a165-70867728950e")).toBe("/staff/bookings/:id");
    expect(redact("token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9abc")).toBe("token <token>");
    reportClientError("mutation", { message: "duplicate key for ana@x.com" });
    await flush();
    expect(calls[0].body.p_message).toBe("duplicate key for <email>");
  });

  it("never throws when the client itself throws synchronously", async () => {
    const { supabase } = await import("@/integrations/supabase/client");
    const spy = vi.spyOn(supabase, "rpc").mockImplementation(() => {
      throw new Error("client exploded");
    });
    expect(() => reportClientError("query", new Error("x"))).not.toThrow();
    spy.mockRestore();
  });

  it("never throws, even when the report itself fails", async () => {
    failNetwork.on = true;
    expect(() => reportClientError("window", new Error("boom"))).not.toThrow();
    await flush();
    expect(calls).toHaveLength(1);
  });

  it("skips noise and signed-out errors", () => {
    expect(shouldReport("ResizeObserver loop completed with undelivered notifications.")).toBe(false);
    expect(shouldReport("Script error.")).toBe(false);
    expect(shouldReport("TypeError: Failed to fetch")).toBe(false);
    expect(shouldReport("x", "at foo (chrome-extension://abc/x.js:1:1)")).toBe(false);
    expect(shouldReport("JWT expired", null, { code: "PGRST301" })).toBe(false);
    expect(shouldReport("JWT expired", null, { code: "PGRST303" })).toBe(false);
    expect(shouldReport("Invalid Refresh Token: Refresh Token Not Found")).toBe(false);
    expect(shouldReport("Failed to fetch dynamically imported module: /assets/x.js")).toBe(false);
    expect(shouldReport("AbortError: The user aborted a request.")).toBe(false);
    expect(shouldReport("Cannot read properties of undefined (reading 'rest')")).toBe(true);
  });

  it("reports permission denied (42501): a blocked grant or RLS policy is what this must catch", () => {
    expect(shouldReport('new row violates row-level security policy for table "popup_leads"', null, { code: "42501" })).toBe(true);
  });

  it("captures uncaught errors and unhandled rejections once installed", async () => {
    installGlobalErrorReporting();
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("uncaught one"), message: "uncaught one" }));
    const rejection = new Event("unhandledrejection") as Event & { reason: unknown };
    rejection.reason = new Error("rejected one");
    window.dispatchEvent(rejection);
    await flush();
    // Fetch order depends on the client's async session lookup.
    expect(calls.map((c) => `${c.body.p_source}:${c.body.p_message}`).sort()).toEqual([
      "promise:rejected one",
      "window:uncaught one",
    ]);
  });
});
