// OEV cancellation / refund policy shown to guests (checkout, booking agreement,
// FAQ, Terms page). Identical copy of supabase/functions/_shared/cancellation-policy.ts,
// which the emails and AI agents use; supabase/functions/_tests/cancellation-policy.test.ts
// fails if the two drift.
//
// Rule (Luis, ClickUp 86e40ach2, 2026-12-03): when the guest cancels, 10% of what
// they paid plus the card processing fee is kept; the rest is refunded.

export const CANCELLATION_POLICY_TITLE = "Cancellation policy";

export const CANCELLATION_POLICY =
  "If you cancel, 10% of what you paid (before the card processing fee) is non-refundable, " +
  "and so is the card processing fee. The rest is refunded to your original payment method.";

export const NOT_CONFIRMED_REFUND = "If we don't confirm your booking, you get a full refund.";
