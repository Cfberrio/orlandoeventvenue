/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { EventPageView } from "@/components/events/EventPageView";
import { FALLBACK_RATES } from "@/lib/bookingPricing";
import { EVENT_PAGES, findEventPage } from "@/lib/eventPages";
import { injectStaticPage } from "../../scripts/inject-static-page";
import { renderStaticPages } from "./staticPages";

const template = readFileSync("index.html", "utf8");

describe("event pages", () => {
  it("each page ships its own title, description, canonical and one H1 in the HTML", () => {
    const pages = renderStaticPages();
    expect(pages.map((p) => p.path)).toEqual(EVENT_PAGES.map((p) => p.path));
    for (const page of pages) {
      const doc = new DOMParser().parseFromString(injectStaticPage(template, page), "text/html");
      expect(doc.title).toBe(page.title);
      expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
        `https://orlandoeventvenue.org${page.path}`,
      );
      expect(doc.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(page.description);
      expect(doc.querySelectorAll("#root h1")).toHaveLength(1);
      expect(doc.querySelector("#root h1")?.textContent?.toLowerCase()).toContain("orlando");
      // The homepage photo shell must not leak into another page.
      expect(doc.querySelector("[data-home-shell]")).toBeNull();
      // Bundled assets do not resolve at build time.
      expect(page.body).not.toContain("/src/");
      // No price in the fixed HTML: prices change in the admin without a deploy.
      expect(page.body).not.toMatch(/\$\d/);
    }
  });

  it("fails loudly if index.html changes shape", () => {
    expect(() => injectStaticPage("<html></html>", renderStaticPages()[0])).toThrow(/expected 1 match/);
  });

  it("titles and descriptions fit a Google result, and no two pages share one", () => {
    for (const p of EVENT_PAGES) {
      expect(p.title.length, p.path).toBeLessThanOrEqual(62);
      expect(p.description.length, p.path).toBeLessThanOrEqual(160);
    }
    expect(new Set(EVENT_PAGES.map((p) => p.title)).size).toBe(EVENT_PAGES.length);
  });

  it("the sitemap lists every event page", () => {
    const xml = readFileSync("public/sitemap.xml", "utf8");
    for (const p of EVENT_PAGES) expect(xml).toContain(`<loc>https://orlandoeventvenue.org${p.path}</loc>`);
  });

  it("shows the price example from live rates, and none while they load", () => {
    const page = EVENT_PAGES[0];
    const rates = { ...FALLBACK_RATES, hourly_rate: 139, cleaning_fee: 199 };
    const { rerender } = render(<EventPageView page={page} rates={null} />);
    expect(screen.queryByText(/\/ hour/)).toBeNull();
    rerender(<EventPageView page={page} rates={rates} />);
    expect(screen.getByText("$894")).toBeInTheDocument();
  });

  it("finds a page with or without a trailing slash", () => {
    expect(findEventPage("/meeting-space-orlando/")?.path).toBe("/meeting-space-orlando");
    expect(findEventPage("/book")).toBeNull();
  });
});
