import { describe, expect, it } from "vitest";

// Contract guard (ClickUp 1dfqjx6wzvp, 2026-12-03): every RPC the browser
// calls must be created by a migration. A renamed function, a typo, or a
// front deployed before its migration otherwise fails only in production,
// and staff see an empty screen instead of their work.

const SOURCES = import.meta.glob<string>(["/src/**/*.{ts,tsx}", "!/src/**/*.test.{ts,tsx}", "!/src/integrations/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});
const MIGRATIONS = import.meta.glob<string>("/supabase/migrations/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
});

// supabase.rpc("x"…), (supabase.rpc as any)("x"…), staffRpc("x"…), rpc(\n 'x'…)
const CALL = /\b(?:rpc|\w+Rpc)\s*(?:as\s+[\w\s]+\))?\s*\)?\s*\(\s*["'`]([a-z_][a-z0-9_]*)["'`]/g;

export function calledRpcs(code: string): string[] {
  return [...code.matchAll(CALL)].map((m) => m[1]);
}

function definedFunctions(): Set<string> {
  const defined = new Set<string>();
  const re = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\(/gi;
  for (const sql of Object.values(MIGRATIONS)) {
    for (const m of sql.matchAll(re)) defined.add(m[1].toLowerCase());
  }
  return defined;
}

describe("every RPC the front calls exists in a migration", () => {
  it("finds the calls and the migrations", () => {
    expect(Object.keys(MIGRATIONS).length).toBeGreaterThan(100);
    const all = new Set(Object.values(SOURCES).flatMap(calledRpcs));
    expect(all.has("get_staff_bookings")).toBe(true);
    expect(all.size).toBeGreaterThan(30);
  });

  it("has no call to a function no migration creates", () => {
    const defined = definedFunctions();
    const missing = Object.entries(SOURCES).flatMap(([file, code]) =>
      calledRpcs(code).filter((fn) => !defined.has(fn)).map((fn) => `${fn} (${file})`),
    );
    expect(missing).toEqual([]);
  });

  it("the call pattern covers every style used in src", () => {
    expect(calledRpcs(`supabase.rpc("a_b", {})`)).toEqual(["a_b"]);
    expect(calledRpcs(`(supabase.rpc as any)("c", {})`)).toEqual(["c"]);
    expect(calledRpcs(`supabase.rpc("d" as any, {})`)).toEqual(["d"]);
    expect(calledRpcs(`staffRpc("e", {})`)).toEqual(["e"]);
    expect(calledRpcs(`await rpc(\n  'f',\n  {})`)).toEqual(["f"]);
  });
});
