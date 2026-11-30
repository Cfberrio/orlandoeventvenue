import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const MIG = read("supabase/migrations/20261201113000_edit_services_catalog.sql");
const FN = read("supabase/functions/update-booking-services/index.ts");
const ADDON = read("supabase/functions/create-addon-invoice/index.ts");
const CONFIG = read("supabase/config.toml");

const fnBody = (name: string) => {
  const start = MIG.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  return MIG.slice(start, MIG.indexOf("$function$;", start));
};

describe("E-1 admin_apply_booking_services", () => {
  const body = fnBody("admin_apply_booking_services");

  it("asserts admin/service, locks the row and compares-and-sets on updated_at", () => {
    expect(body).toMatch(/PERFORM public\._assert_admin_or_service\(\);/);
    expect(body).toMatch(/FROM public\.bookings WHERE id = p_booking_id FOR UPDATE/);
    expect(body).toMatch(/v_b\.updated_at IS DISTINCT FROM p_expected_updated_at/);
    expect(body.indexOf("FOR UPDATE")).toBeLessThan(body.indexOf("UPDATE public.bookings"));
  });

  it("only the edge function may call it (amounts come from the server calculator)", () => {
    expect(MIG).toMatch(/REVOKE ALL ON FUNCTION public\.admin_apply_booking_services\([^)]*\) FROM PUBLIC, anon, authenticated;/);
    expect(MIG).toMatch(/GRANT EXECUTE ON FUNCTION public\.admin_apply_booking_services\([^)]*\) TO service_role;/);
  });

  it("refuses while the guest is in checkout or another price difference is open", () => {
    expect(body).toMatch(/v_b\.slot_hold_until > now\(\)/);
    expect(body).toMatch(/kind IN \('services_price', 'reschedule_price'\)/);
    expect(body).toMatch(/\(p_mode = 'unpaid_reprice'\) IS DISTINCT FROM v_unpaid/);
  });

  it("checks the bar trigger's price against the server's and that unpaid amounts add up", () => {
    expect(body).toMatch(/the bar price changed while you were editing/);
    expect(body).toMatch(/the new amounts do not add up/);
    expect(body).toMatch(/the price difference does not add up/);
  });

  it("paid bookings: money stays as sold, a services_price review holds the difference", () => {
    expect(body).toMatch(/SET bar_subtotal = v_b\.bar_subtotal, bar_rate_per_guest = v_b\.bar_rate_per_guest/);
    expect(body).toMatch(/INSERT INTO public\.booking_money_reviews \(booking_id, kind, details\)\s+VALUES \(p_booking_id, 'services_price'/);
    expect(MIG).toMatch(/CHECK \(kind IN \('refund', 'reschedule_price', 'staff_hours', 'services_price'\)\)/);
  });

  it("recalculates unpaid production pay from the package window and flags staff", () => {
    expect(body).toMatch(/PERFORM public\.populate_staff_payroll_items\(v_a\.id, false\);/);
    expect(body).toMatch(/p\.paid_status = 'paid'/);
    expect(body).toMatch(/'source', 'services_change'/);
  });

  it("writes a booking_events audit row", () => {
    expect(body).toMatch(/INSERT INTO public\.booking_events \(booking_id, event_type, channel, metadata\)\s+VALUES \(p_booking_id, 'services_changed', 'admin'/);
  });
});

describe("E-1 deciding the difference", () => {
  const resolveFn = fnBody("admin_resolve_services_price");
  const invoiceFn = fnBody("admin_create_services_invoice");

  it("never refunds automatically; apply_to_balance re-checks the stored total, link and balance", () => {
    expect(resolveFn).toMatch(/'apply_to_balance', 'charged_separately', 'refunded_separately', 'waived'/);
    expect(resolveFn).toMatch(/the booking total changed since this difference was computed/);
    expect(resolveFn).toMatch(/balance_link_expires_at > now\(\)/);
    expect(resolveFn).toMatch(/v_new_balance < 0/);
    expect(resolveFn).toMatch(/'admin_correction'/);
    expect(resolveFn).not.toMatch(/net\.http_post|create-addon-invoice/);
  });

  it("the add-on invoice is created and the review resolved in one transaction, at the review's amount", () => {
    expect(invoiceFn).toMatch(/adjustment_amount, adjustment_label, money_review_id/);
    expect(invoiceFn).toMatch(/v_delta < 0\.50/);
    expect(invoiceFn).toMatch(/decision = 'charged_separately'/);
    expect(MIG).toMatch(/booking_addon_invoices_one_per_review_uidx/);
  });
});

describe("E-1 edge function update-booking-services", () => {
  it("is admin-only and declared verify_jwt=false", () => {
    expect(FN).toMatch(/authorizeAdminOrService\(/);
    expect(CONFIG).toMatch(/\[functions\.update-booking-services\]\s+verify_jwt = false/);
  });

  it("never reads an amount from the request and refuses if the price moved since the preview", () => {
    expect(FN).not.toMatch(/body\.(amount|total|deposit|delta)\b/);
    expect(FN).toMatch(/toCents\(expected\) !== toCents\(newTotal\)/);
    expect(FN).toMatch(/p_expected_updated_at: booking\.updated_at/);
  });

  it("uses the shared calculator and the checkout coupon rules for unpaid bookings", () => {
    expect(FN).toMatch(/from "\.\.\/_shared\/services-change\.ts"/);
    expect(FN).toMatch(/priceMismatches\(/);
    expect(FN).toMatch(/coupon\.unusable_reason/);
    expect(FN).not.toMatch(/new Stripe|esm\.sh\/stripe/);
  });
});

describe("E-1 create-addon-invoice adjustment line (Stripe split untouched)", () => {
  it("checks the adjustment against its resolved services review", () => {
    expect(ADDON).toMatch(/review\.kind !== "services_price"/);
    expect(ADDON).toMatch(/review\.decision_details\?\.invoice_id !== invoice\.id/);
    expect(ADDON).toMatch(/reviewDelta !== Math\.round\(adjustmentAmount \* 100\)/);
    expect(ADDON).toMatch(/type: "service_change"/);
  });

  it("keeps the 80/20 Connect transfer on the whole charge", () => {
    expect(ADDON).toMatch(/transfer_data: \{\s+destination: connectedAccountId,\s+amount: Math\.round\(totalAmountCentsWithFee \* 0\.20\),/);
  });

  it("an adjustment is only the twin of the same review", () => {
    expect(ADDON).toMatch(/"money_review_id",\s+"adjustment_amount",\s+\] as const;/);
  });
});

describe("E-2 catalog writer", () => {
  const body = fnBody("admin_update_catalog_item");

  it("one validated, audited writer; browser writes revoked", () => {
    expect(body).toMatch(/PERFORM public\._assert_admin_or_service\(\);/);
    expect(body).toMatch(/INSERT INTO public\.venue_pricing_changes/);
    expect(body).toMatch(/cannot be turned off/);
    expect(body).toMatch(/deposit percentage must be between 1 and 100/);
    expect(MIG).toMatch(/REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public\.venue_pricing FROM anon, authenticated;/);
  });

  it("key, category and unit cannot change (checkout only knows the existing keys)", () => {
    const update = body.slice(body.indexOf("UPDATE public.venue_pricing"), body.indexOf("RETURNING * INTO v_new"));
    expect(update).toMatch(/SET label = v_label/);
    expect(update).not.toMatch(/item_key =|category =|price_unit =/);
  });

  it("bar labels come from the catalog", () => {
    expect(fnBody("get_bar_package_label")).toMatch(/FROM public\.venue_pricing vp/);
  });

  it("the admin page saves through the RPC and shows bar packages", () => {
    const page = read("src/pages/admin/Pricing.tsx");
    expect(page).toMatch(/rpc\("admin_update_catalog_item"/);
    expect(page).not.toMatch(/from\("venue_pricing" as any\)\s*\.(insert|update)/);
    expect(page).toMatch(/"bar_service"/);
  });

  it("the booking page reads labels and on/off from the catalog", () => {
    const step = read("src/components/booking/AddOnsStep.tsx");
    expect(step).toMatch(/isServiceOffered\(catalog, `package_\$\{k\}`\)/);
    expect(step).toMatch(/serviceLabel\(catalog, "setup_breakdown"\)/);
    expect(step).not.toMatch(/Basic Package: \$\{p\.package_basic\}/);
  });
});
