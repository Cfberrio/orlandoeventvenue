import { describe, expect, it } from "vitest";
import {
  CONTACT_STEP_ITEMS,
  CONTACT_STEP_MESSAGES,
  missingSummary,
  orderMissingItems,
  scrollTargetTop,
} from "./contactStepMissing";
import { formatPhoneNumber, isValidPhone } from "./utils";

describe("orderMissingItems", () => {
  it("orders invalid fields top to bottom regardless of input order", () => {
    expect(orderMissingItems(["signature", "agreeToRules", "email"], true)).toEqual([
      "email",
      "agreeToRules",
      "signature",
    ]);
  });

  it("adds the license last when no license is present", () => {
    expect(orderMissingItems(["initials"], false)).toEqual(["initials", "license"]);
    expect(orderMissingItems([], false)).toEqual(["license"]);
  });

  it("returns nothing when everything is filled", () => {
    expect(orderMissingItems([], true)).toEqual([]);
  });

  it("ignores optional fields (company, beer & wine) and unknown names", () => {
    expect(orderMissingItems(["company", "beerWineService", "signatureDate"], true)).toEqual([]);
  });

  it("has a message for every required item", () => {
    for (const item of CONTACT_STEP_ITEMS) expect(CONTACT_STEP_MESSAGES[item]).toBeTruthy();
  });
});

describe("missingSummary", () => {
  it("is null when nothing is missing", () => {
    expect(missingSummary([])).toBeNull();
  });
  it("uses singular and plural", () => {
    expect(missingSummary(["signature"])).toBe("1 item left: signature");
    expect(missingSummary(["signature", "license"])).toBe("2 items left: signature, driver's license");
  });
});

describe("scrollTargetTop", () => {
  it("leaves room for the sticky header plus a gap", () => {
    // element 900px below the viewport top, page scrolled 200px, 64px header
    expect(scrollTargetTop(900, 200, 64)).toBe(900 + 200 - 64 - 16);
  });
  it("never goes negative", () => {
    expect(scrollTargetTop(-500, 100, 80)).toBe(0);
  });
});


describe("formatPhoneNumber with a pasted country code", () => {
  it("drops a leading 1 from an 11-digit number", () => {
    expect(formatPhoneNumber("+1 407 123 4567")).toBe("(407) 123-4567");
    expect(formatPhoneNumber("1 (407) 123-4567")).toBe("(407) 123-4567");
  });
  it("keeps plain 10-digit input and partial typing as before", () => {
    expect(formatPhoneNumber("4071234567")).toBe("(407) 123-4567");
    expect(formatPhoneNumber("407")).toBe("407");
    expect(formatPhoneNumber("40712")).toBe("(407) 12");
    expect(isValidPhone(formatPhoneNumber("+1 407 123 4567"))).toBe(true);
  });
});
