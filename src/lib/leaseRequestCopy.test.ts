import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { KIND_TEXT, T } from "@/lib/leaseRequest";
import { COPY_FIELDS, applyLeaseCopy, defaultCopy } from "@/lib/leaseRequestCopy";

describe("lessee page text overrides", () => {
  it("every editable key has a default in both languages", () => {
    for (const f of COPY_FIELDS) {
      expect(defaultCopy(f.key, "en").length).toBeGreaterThan(0);
      expect(defaultCopy(f.key, "es").length).toBeGreaterThan(0);
    }
  });

  it("applies saved texts, splits list texts by line, and ignores unknown or empty rows", () => {
    const originalTitle = T.title.en;
    applyLeaseCopy([
      { key: "T.title", lang: "en", value: "Request dates" },
      { key: "kind.social.help", lang: "es", value: "Un evento suyo." },
      { key: "T.socialRules", lang: "en", value: "Rule one\n\n Rule two " },
      { key: "T.nope", lang: "en", value: "x" },
      { key: "T.subtitle", lang: "en", value: "   " },
    ]);
    expect(T.title.en).toBe("Request dates");
    expect(T.title.es).toBe(defaultCopy("T.title", "es"));
    expect(KIND_TEXT.social.es.help).toBe("Un evento suyo.");
    expect(T.socialRules.en).toEqual(["Rule one", "Rule two"]);
    expect(T.subtitle.en).toBe(defaultCopy("T.subtitle", "en"));

    // A removed row brings the default back.
    applyLeaseCopy([]);
    expect(T.title.en).toBe(originalTitle);
    expect(T.socialRules.en.join("\n")).toBe(defaultCopy("T.socialRules", "en"));
  });
});
