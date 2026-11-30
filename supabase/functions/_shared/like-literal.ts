// Exact, case-insensitive match through PostgREST .ilike(): escape the LIKE
// wildcards so an address with "_" or "%" matches only itself, never another
// customer's row (a_b@x.com would otherwise also match axb@x.com).
// No Deno imports: vitest-testable.

/** Escape LIKE wildcards (\ % _) so the value matches only itself. */
export function likeLiteral(value: string): string {
  return (value ?? "").replace(/[\\%_]/g, (c) => `\\${c}`);
}
