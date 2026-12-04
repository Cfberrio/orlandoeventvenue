// Step 5 (Contact & Policies) of the booking flow: which required items are
// still missing, in the order they appear on the page (top to bottom), plus the
// plain-language message shown under each one. "Proceed to Payment" scrolls to
// the first item of this list, so the order must follow the layout.

export const CONTACT_STEP_ITEMS = [
  "fullName",
  "email",
  "phone",
  "agreeToRules",
  "agreeToSms",
  "initials",
  "signerName",
  "signature",
  "license",
] as const;

export type ContactStepItem = (typeof CONTACT_STEP_ITEMS)[number];

/** Message shown right under the item. Short, plain, says what to do. */
export const CONTACT_STEP_MESSAGES: Record<ContactStepItem, string> = {
  fullName: "Please enter your full name.",
  email: "Please enter a valid email address, like name@example.com.",
  phone: "Please enter a 10-digit US phone number.",
  agreeToRules: "Please check this box to agree to the venue rules.",
  agreeToSms: "Please check this box to agree to booking text messages.",
  initials: "Please type your initials (2 to 4 letters).",
  signerName: "Please type your name.",
  signature: "Please sign in the box.",
  license: "Please add a photo of your driver's license.",
};

/** Short names for the "N items left" summary. */
export const CONTACT_STEP_LABELS: Record<ContactStepItem, string> = {
  fullName: "full name",
  email: "email",
  phone: "phone",
  agreeToRules: "venue rules checkbox",
  agreeToSms: "text messages checkbox",
  initials: "initials",
  signerName: "signer name",
  signature: "signature",
  license: "driver's license",
};

/** Items fields that take typing; these get keyboard focus. The rest
 * (checkboxes, signature pad, license upload) only get the highlight. */
export const CONTACT_STEP_TEXT_FIELDS: ReadonlySet<ContactStepItem> = new Set([
  "fullName",
  "email",
  "phone",
  "initials",
  "signerName",
]);

/**
 * Orders the missing items top to bottom.
 * @param invalidFields field names that failed validation (any order)
 * @param hasLicense whether a license file is picked or already uploaded
 */
export function orderMissingItems(
  invalidFields: Iterable<string>,
  hasLicense: boolean,
): ContactStepItem[] {
  const invalid = new Set(invalidFields);
  if (!hasLicense) invalid.add("license");
  return CONTACT_STEP_ITEMS.filter((item) => invalid.has(item));
}

/** "1 item left: signature" / "2 items left: signature, driver's license" */
export function missingSummary(items: readonly ContactStepItem[]): string | null {
  if (items.length === 0) return null;
  const names = items.map((i) => CONTACT_STEP_LABELS[i]).join(", ");
  return `${items.length} ${items.length === 1 ? "item" : "items"} left: ${names}`;
}

/**
 * Window scroll position that puts `elementTop` (viewport-relative) just below
 * a sticky header, with a little breathing room.
 */
export function scrollTargetTop(
  elementTop: number,
  currentScrollY: number,
  stickyHeaderHeight: number,
  gap = 16,
): number {
  return Math.max(0, Math.round(elementTop + currentScrollY - stickyHeaderHeight - gap));
}
