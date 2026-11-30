import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { likeLiteral } from "../_shared/like-literal.ts";

describe("likeLiteral", () => {
  it("escapes _ % and backslash", () => {
    expect(likeLiteral("a_b@x.com")).toBe("a\\_b@x.com");
    expect(likeLiteral("100%@x.com")).toBe("100\\%@x.com");
    expect(likeLiteral("a\\b")).toBe("a\\\\b");
  });

  it("leaves a normal address unchanged", () => {
    expect(likeLiteral("Jane.Doe+tag@Gmail.com")).toBe("Jane.Doe+tag@Gmail.com");
  });

  it("tolerates null-ish input", () => {
    expect(likeLiteral(undefined as unknown as string)).toBe("");
  });
});

// Every email lookup by .ilike must go through likeLiteral (ClickUp 86e40hqzv).
describe("email ilike lookups are escaped", () => {
  const files = [
    "supabase/functions/composio-gmail-webhook/index.ts",
    "supabase/functions/ghl-sms-draft/index.ts",
    "supabase/functions/process-discount-drip/index.ts",
  ];
  for (const f of files) {
    it(f, () => {
      const src = readFileSync(f, "utf8");
      expect(src).not.toMatch(/\.ilike\(\s*"email"\s*,\s*email\s*\)/);
      expect(src).toMatch(/\.ilike\(\s*"email"\s*,\s*likeLiteral\(/);
      expect(src).toMatch(/from "\.\.\/_shared\/like-literal\.ts"/);
    });
  }
});
