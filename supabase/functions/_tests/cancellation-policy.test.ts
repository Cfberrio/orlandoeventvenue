/**
 * Cancellation policy wording (ClickUp 86e40ach2, Luis 2026-12-03: "the 10% is
 * non-refundable"; DW4ZJ7 kept 10% of what was paid + the card fee).
 *
 * Before this, the policy appeared nowhere a guest could read it, and checkout
 * said "Full refund available if booking is not confirmed", which reads as a
 * full refund on any cancellation made before the office confirms.
 *
 * Guards:
 * - front (src/lib/cancellationPolicy.ts) and edge (_shared/cancellation-policy.ts)
 *   copies say exactly the same thing;
 * - every guest surface that should show it imports it;
 * - the old misleading checkout line is gone and nobody calls it a "deposit".
 *
 * Run: bun run test:edge
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as edge from "../_shared/cancellation-policy.ts";
import * as front from "../../../src/lib/cancellationPolicy.ts";

const root = resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("cancellation policy wording", () => {
  it("front and edge copies are identical", () => {
    expect(front.CANCELLATION_POLICY).toBe(edge.CANCELLATION_POLICY);
    expect(front.CANCELLATION_POLICY_TITLE).toBe(edge.CANCELLATION_POLICY_TITLE);
    expect(front.NOT_CONFIRMED_REFUND).toBe(edge.NOT_CONFIRMED_REFUND);
  });

  it("states the approved rule: 10% of what was paid plus the card fee", () => {
    expect(edge.CANCELLATION_POLICY).toMatch(/10% of what you paid \(before the card processing fee\) is non-refundable, and so is the card processing fee/);
    expect(edge.CANCELLATION_POLICY).not.toMatch(/deposit/i);
    expect(edge.NOT_CONFIRMED_REFUND).not.toMatch(/deposit/i);
  });

  it.each([
    ["src/components/booking/PaymentStep.tsx", "@/lib/cancellationPolicy"],
    ["src/components/booking/ContactPoliciesStep.tsx", "@/lib/cancellationPolicy"],
    ["src/components/home/FaqSection.tsx", "@/lib/cancellationPolicy"],
    ["src/pages/TermsOfUse.tsx", "@/lib/cancellationPolicy"],
    ["supabase/functions/send-booking-confirmation/index.ts", "../_shared/cancellation-policy.ts"],
    ["supabase/functions/_shared/venue-facts.ts", "./cancellation-policy.ts"],
  ])("%s uses the shared wording", (file, mod) => {
    const src = read(file);
    expect(src).toContain(mod);
    expect(src).toMatch(/CANCELLATION_POLICY\b/);
  });

  it("cancellation email links the policy instead of quoting the guest-cancel rule (OEV cancels too)", () => {
    const src = read("supabase/functions/cancel-booking/index.ts");
    expect(src).toContain("CANCELLATION_POLICY_URL");
    expect(src).not.toMatch(/\$\{CANCELLATION_POLICY\}/);
    expect(edge.CANCELLATION_POLICY_URL).toBe("https://orlandoeventvenue.org/terms-of-use#cancellation-policy");
  });

  it("checkout no longer promises a full refund on any unconfirmed cancellation", () => {
    expect(read("src/components/booking/PaymentStep.tsx")).not.toContain("Full refund available if booking is not confirmed");
  });

  it("the booking agreement names the policy the guest is signing", () => {
    const src = read("src/components/booking/ContactPoliciesStep.tsx");
    expect(src).toContain("Venue Rules & Fee Schedule and the Cancellation Policy");
    expect(src).toContain("Venue Rules & Fee Schedule and Cancellation Policy for this booking");
  });
});
