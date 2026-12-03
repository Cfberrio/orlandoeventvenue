import { describe, expect, it } from "vitest";

// Regression guard (2026-12-03): `const rpc = supabase.rpc` detaches the
// method from the client, so every call threw "Cannot read properties of
// undefined (reading 'rest')". That broke the staff portal list/detail and two
// admin cards in production. Call supabase.rpc(...) directly, or wrap it.
// `x = supabase.rpc`, `x = (supabase as any).from`, `{ rpc } = supabase`…
const UNBOUND = /=\s*\(?\s*\(?\s*supabase(\s+as\s+\w+\s*\))?\.(rpc|from)\s*\)?\s*(as\b|;|,|$)/m;
const DESTRUCTURED = /\{\s*[^}]*\b(rpc|from)\b[^}]*\}\s*=\s*\(?\s*supabase\b/;

const SOURCES = import.meta.glob<string>(["/src/**/*.{ts,tsx}", "!/src/**/*.test.{ts,tsx}"], {
  query: "?raw",
  import: "default",
  eager: true,
});

describe("supabase.rpc / .from are never detached from the client", () => {
  it("has no `x = supabase.rpc` assignments in src", () => {
    const files = Object.entries(SOURCES);
    expect(files.length).toBeGreaterThan(100);
    const offenders = files.filter(([, code]) => UNBOUND.test(code) || DESTRUCTURED.test(code)).map(([f]) => f);
    expect(offenders).toEqual([]);
  });

  it("the pattern catches the old bug and allows the wrapper", () => {
    expect(UNBOUND.test("const staffRpc = supabase.rpc as unknown as (")).toBe(true);
    expect(UNBOUND.test("const rpc = supabase.rpc as any;")).toBe(true);
    expect(UNBOUND.test("const rpc = (supabase as any).rpc;")).toBe(true);
    expect(DESTRUCTURED.test("const { rpc } = supabase;")).toBe(true);
    expect(UNBOUND.test("const rpc = ((...args: unknown[]) => (supabase.rpc as any)(...args)) as any;")).toBe(false);
  });
});
