import { defineConfig } from "vitest/config";

// Dedicated config for edge-function tests that are plain Node/vitest
// (source-analysis + pure-math). Deno-only tests are not included here.
export default defineConfig({
  test: {
    environment: "node",
    include: [
      "supabase/functions/_tests/split-payment.test.ts",
      "supabase/functions/_tests/invoice-fee-integrity.test.ts",
      "supabase/functions/_tests/meta-core.test.ts",
      "supabase/functions/_tests/reschedule-plan.test.ts",
      "supabase/functions/_tests/internal-auth.test.ts",
      "supabase/functions/_tests/lead-silence.test.ts",
      "supabase/functions/_tests/booking-pricing.test.ts",
      "supabase/functions/_tests/billing-integrity.test.ts",
      "supabase/functions/_tests/readiness-lifecycle.test.ts",
      "supabase/functions/_tests/phase1a-security.test.ts",
      "supabase/functions/_tests/phase1b-quickwins.test.ts",
      "supabase/functions/_tests/phase1b-payroll.test.ts",
      "supabase/functions/_tests/phase1b-record-payment.test.ts",
      "supabase/functions/_tests/phase1b-cancel.test.ts",
      "supabase/functions/_tests/phase1b-reschedule.test.ts",
      "supabase/functions/_tests/phase1b-status.test.ts",
      "supabase/functions/_tests/phase1b-revenue.test.ts",
      "supabase/functions/_tests/phase1b-recurring.test.ts",
      "supabase/functions/_tests/event-types.test.ts",
      "supabase/functions/_tests/phase1b-summary-coupons.test.ts",
      "supabase/functions/_tests/phase2-quickwins.test.ts",
      "supabase/functions/_tests/phase2-cleaning.test.ts",
      "supabase/functions/_tests/phase2-invoices.test.ts",
      "supabase/functions/_tests/phase2-status.test.ts",
      "supabase/functions/_tests/phase2-admin-booking.test.ts",
      "supabase/functions/_tests/phase2-slot-hold.test.ts",
      "supabase/functions/_tests/readiness-every-origin.test.ts",
      "supabase/functions/_tests/return-url.test.ts",
      "supabase/functions/_tests/reports-second-pass.test.ts",
      "supabase/functions/_tests/staff-login.test.ts",
      "supabase/functions/_tests/like-literal.test.ts",
      "supabase/functions/_tests/services-change.test.ts",
      "supabase/functions/_tests/edit-services-catalog.test.ts",
    ],
  },
});
