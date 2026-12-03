// OEV cancellation / refund policy: the one wording every guest-facing surface uses.
//
// Rule (Luis, ClickUp 86e40ach2, 2026-12-03): when the guest cancels, 10% of what
// they paid plus the card processing fee is kept; the rest is refunded. Worked
// example OEV-DW4ZJ7: paid $298 + $11.18 fee, kept $29.80 + $11.18 = $40.98.
// If OEV does not confirm a booking, the guest gets everything back.
//
// The frontend keeps an identical copy in src/lib/cancellationPolicy.ts (edge
// functions cannot import from src). _tests/cancellation-policy.test.ts fails if
// the two drift. Brand rule: never call the first payment a "deposit".

export const CANCELLATION_POLICY_TITLE = "Cancellation policy";

export const CANCELLATION_POLICY =
  "If you cancel, 10% of what you paid (before the card processing fee) is non-refundable, " +
  "and so is the card processing fee. The rest is refunded to your original payment method.";

export const NOT_CONFIRMED_REFUND = "If we don't confirm your booking, you get a full refund.";

// Linked from the cancellation email, which also goes out when OEV cancels, so it
// points to the policy instead of quoting the guest-cancel rule.
export const CANCELLATION_POLICY_URL = "https://orlandoeventvenue.org/terms-of-use#cancellation-policy";
