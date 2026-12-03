import { describe, expect, it } from "vitest";
import {
  prepItemsFrom,
  prepStatusLabel,
  buildPrepItems,
  describeTablecloths,
  normalizeTableclothColor,
  tableclothColorLabel,
  tableclothLines,
} from "./tableclothPrep";

const noBookingCloths = { tablecloths: false, tablecloth_quantity: 0, tablecloth_color: null, setup_breakdown: false };

describe("tableclothLines", () => {
  it("adds the booking and every paid add-on, per color", () => {
    const { paid, pending } = tableclothLines(
      { tablecloths: true, tablecloth_quantity: 4, tablecloth_color: "white" },
      [
        { tablecloths: true, tablecloth_quantity: 3, tablecloth_color: "white" },
        { tablecloths: true, tablecloth_quantity: 2, tablecloth_color: "black" },
      ],
    );
    expect(paid).toEqual([
      { color: "white", quantity: 7 },
      { color: "black", quantity: 2 },
    ]);
    expect(pending).toEqual([]);
  });

  it("does not sum two pending invoices for the same items (Maribel, OEV-E6CHMR)", () => {
    const { paid, pending } = tableclothLines(noBookingCloths, [], [
      { tablecloths: true, tablecloth_quantity: 10, tablecloth_color: "white", setup_breakdown: true },
      { tablecloths: true, tablecloth_quantity: 10, tablecloth_color: "white" },
    ]);
    expect(paid).toEqual([]);
    expect(pending).toEqual([{ color: "white", quantity: 10 }]);
  });

  it("ignores a quantity when tablecloths is false", () => {
    const { paid } = tableclothLines({ tablecloths: false, tablecloth_quantity: 8, tablecloth_color: "black" });
    expect(paid).toEqual([]);
  });

  it("keeps rows without a color apart", () => {
    const { paid } = tableclothLines({ tablecloths: true, tablecloth_quantity: 5, tablecloth_color: null }, [
      { tablecloths: true, tablecloth_quantity: 2, tablecloth_color: "black" },
    ]);
    expect(paid).toEqual([
      { color: null, quantity: 5 },
      { color: "black", quantity: 2 },
    ]);
  });
});

describe("labels", () => {
  it("describes quantities and colors", () => {
    expect(describeTablecloths([{ color: "white", quantity: 10 }])).toBe("10 white tablecloths");
    expect(describeTablecloths([{ color: "black", quantity: 1 }])).toBe("1 black tablecloth");
    expect(describeTablecloths([{ color: null, quantity: 3 }])).toBe("3 tablecloths (color not set)");
  });

  it("only accepts black or white", () => {
    expect(normalizeTableclothColor("white")).toBe("white");
    expect(normalizeTableclothColor("red")).toBeNull();
    expect(tableclothColorLabel("black")).toBe("Black");
    expect(tableclothColorLabel(null)).toBe("Color not set");
  });
});

describe("buildPrepItems", () => {
  it("is empty when nothing needs preparing", () => {
    expect(buildPrepItems(noBookingCloths)).toEqual([]);
  });

  it("shows pending-only tablecloths and setup as pending (Maribel)", () => {
    const items = buildPrepItems(noBookingCloths, [], [
      { tablecloths: true, tablecloth_quantity: 10, tablecloth_color: "white", setup_breakdown: true },
      { tablecloths: true, tablecloth_quantity: 10, tablecloth_color: "white" },
    ]);
    expect(items).toEqual([
      { key: "tablecloths", label: "10 white tablecloths", status: "pending", pendingNote: null, done: null },
      { key: "setup_breakdown", label: "Setup & breakdown (tables and chairs)", status: "pending", pendingNote: null, done: null },
    ]);
  });

  it("turns paid once an add-on is paid, and carries the tick", () => {
    const check = { item: "tablecloths", done_at: "2026-12-05T22:30:00Z", done_by: "Marielysa Castellano" };
    const items = buildPrepItems(
      noBookingCloths,
      [{ tablecloths: true, tablecloth_quantity: 10, tablecloth_color: "white" }],
      [],
      [check],
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key: "tablecloths", status: "paid", label: "10 white tablecloths", done: check });
  });

  it("notes an extra pending request next to paid tablecloths", () => {
    const [item] = buildPrepItems(
      { tablecloths: true, tablecloth_quantity: 4, tablecloth_color: "white" },
      [],
      [{ tablecloths: true, tablecloth_quantity: 5, tablecloth_color: "black" }],
    );
    expect(item.status).toBe("paid");
    expect(item.label).toBe("4 white tablecloths");
    expect(item.pendingNote).toBe(
      "Another invoice for 5 black tablecloths is not paid yet. Set out only the paid ones unless the office says otherwise.",
    );
  });

  it("Maribel today: $75 tablecloths paid, setup + tablecloths invoice still pending", () => {
    const items = buildPrepItems(
      noBookingCloths,
      [{ tablecloths: true, tablecloth_quantity: 10, tablecloth_color: "white", setup_breakdown: false }],
      [{ tablecloths: true, tablecloth_quantity: 10, tablecloth_color: "white", setup_breakdown: true }],
    );
    expect(items.map((i) => [i.key, i.label, i.status])).toEqual([
      ["tablecloths", "10 white tablecloths", "paid"],
      ["setup_breakdown", "Setup & breakdown (tables and chairs)", "pending"],
    ]);
    // Paid 10 stays 10: the duplicate pending invoice never adds up.
    expect(items[0].pendingNote).toContain("is not paid yet");
  });

  it("setup from the booking itself is paid", () => {
    const items = buildPrepItems({ ...noBookingCloths, setup_breakdown: true });
    expect(items).toEqual([
      { key: "setup_breakdown", label: "Setup & breakdown (tables and chairs)", status: "paid", pendingNote: null, done: null },
    ]);
  });
});

describe("prepItemsFrom / prepStatusLabel", () => {
  it("handles a missing or empty payload", () => {
    expect(prepItemsFrom(null)).toEqual([]);
    expect(prepItemsFrom({})).toEqual([]);
  });

  it("reads the list payload", () => {
    const items = prepItemsFrom({
      booking: { tablecloths: true, tablecloth_quantity: 6, tablecloth_color: "black" },
      prep_checks: [{ item: "tablecloths", done_at: "2026-12-05T22:00:00Z", done_by: "A" }],
    });
    expect(items[0].label).toBe("6 black tablecloths");
    expect(prepStatusLabel(items[0])).toBe("Set out");
  });

  it("labels paid and pending", () => {
    expect(prepStatusLabel({ status: "paid", done: null })).toBe("Paid");
    expect(prepStatusLabel({ status: "pending", done: null })).toBe("Pending payment: confirm with the office");
  });
});
