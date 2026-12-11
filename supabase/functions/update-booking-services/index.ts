// E-1 (ClickUp 86e40ach2): change the package, package hours, setup,
// tablecloths or bar of a website booking after it was booked.
//
// POST { booking_id, action: "preview" | "apply", services: {...},
//        expected_new_total?: number, reason?: string }
//
// The price is computed here with the shared calculator (booking-pricing.ts
// via services-change.ts) from the live catalog; the browser never sends an
// amount. "apply" recomputes and refuses if the result differs from what the
// office previewed, then stores it with admin_apply_booking_services in one
// transaction (compare-and-set on the booking's updated_at).
//
// Nothing here talks to Stripe. A difference on a paid booking becomes an open
// booking_money_reviews row ('services_price') that the office decides in the
// admin panel (balance, add-on invoice, refund recorded elsewhere, waive).

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { authorizeAdminOrService, supabaseAdminAuthDeps } from "../_shared/admin-auth.ts";
import { withBuild } from "../_shared/build-info.ts";
import { checkCouponForBooking, priceMismatches, toCents } from "../_shared/booking-pricing.ts";
import { loadActivePriceKeys, loadCoupon, loadLatestSnapshot, loadPricingRates } from "../_shared/billing-server.ts";
import {
  type BarRate,
  computeServicesDelta,
  computeUnpaidReprice,
  diffServices,
  normalizeConfig,
  servicesConfigError,
  servicesEditMode,
  type SoldDiscount,
  storedConfig,
} from "../_shared/services-change.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(withBuild(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceKey);

    const auth = await authorizeAdminOrService(req.headers.get("Authorization"), serviceKey, supabaseAdminAuthDeps(supabase));
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
    const actorId = auth.via === "admin" ? auth.userId : null;

    // deno-lint-ignore no-explicit-any
    let body: any;
    try {
      body = await req.json();
    } catch {
      return json({ ok: false, error: "invalid_body" }, 400);
    }
    const bookingId = body?.booking_id;
    const action = body?.action === "apply" ? "apply" : body?.action === "preview" ? "preview" : null;
    if (typeof bookingId !== "string" || !UUID_RE.test(bookingId) || !action || typeof body?.services !== "object" || body.services === null) {
      return json({ ok: false, error: "invalid_request", message: "booking_id, action and services are required." }, 400);
    }
    const reason = typeof body.reason === "string" ? body.reason.slice(0, 500) : null;

    const { data: booking, error: bookingError } = await supabase.from("bookings").select("*").eq("id", bookingId).maybeSingle();
    if (bookingError) return json({ ok: false, error: "booking_read_failed", message: bookingError.message }, 500);
    if (!booking) return json({ ok: false, error: "booking_not_found", message: "Booking not found." }, 404);

    const mode = servicesEditMode(booking);
    if (mode.mode === null) return json({ ok: false, error: "not_editable", message: mode.reason }, 409);

    const next = normalizeConfig(body.services);
    const prev = storedConfig(booking);
    const diff = diffServices(prev, next);

    const [rates, activeKeys, barRows, openReviews] = await Promise.all([
      loadPricingRates(supabase),
      loadActivePriceKeys(supabase),
      supabase.from("venue_pricing").select("item_key, price, label").eq("category", "bar_service").eq("is_active", true),
      supabase.from("booking_money_reviews").select("id, kind").eq("booking_id", bookingId).eq("status", "open")
        .in("kind", ["services_price", "reschedule_price"]),
    ]);
    if (barRows.error) return json({ ok: false, error: "catalog_read_failed", message: barRows.error.message }, 500);
    if (openReviews.error) return json({ ok: false, error: "review_read_failed", message: openReviews.error.message }, 500);
    if ((openReviews.data ?? []).length > 0) {
      return json({ ok: false, error: "open_price_review", message: "This booking has an open price difference. Decide it first, then edit the services." }, 409);
    }
    const barRates: Record<string, BarRate> = {};
    for (const r of barRows.data ?? []) barRates[r.item_key] = { rate: Number(r.price), label: r.label };

    const configError = servicesConfigError(next, booking, activeKeys, diff);
    if (configError) return json({ ok: false, error: "invalid_services", message: configError }, 422);

    const base = { ok: true, mode: mode.mode, changed: diff.any, diff, old_services: prev, new_services: next, updated_at: booking.updated_at };
    if (!diff.any) return json({ ...base, new_total: Number(booking.total_amount ?? 0), delta: 0 });

    // deno-lint-ignore no-explicit-any
    let amounts: Record<string, any>;
    let newTotal: number;
    let delta: number;

    if (mode.mode === "unpaid_reprice") {
      // Same coupon rule create-checkout applies before charging.
      const code = String(booking.discount_code || "").trim().toUpperCase();
      const coupon = code ? await loadCoupon(supabase, code) : null;
      if (code && (!coupon || !coupon.is_active || coupon.unusable_reason || !checkCouponForBooking(coupon, booking.booking_type).ok)) {
        return json({
          ok: false,
          error: "discount_invalid",
          message: `The discount code ${code} on this unpaid booking is no longer valid, so checkout would refuse it anyway. Ask the guest to rebook.`,
        }, 409);
      }
      const r = computeUnpaidReprice(booking, next, rates, barRates, coupon);
      // Sanity: what we store is exactly what create-checkout will accept.
      const mismatches = priceMismatches({
        base_rental: r.base_rental,
        cleaning_fee: r.cleaning_fee,
        package_cost: r.package_cost,
        optional_services: r.optional_services,
        bartender_cost: r.bartender_cost,
        bar_setup_cost: r.bar_setup_cost,
        discount_amount: r.discount_amount,
        discount_code: booking.discount_code,
        total_amount: r.total_amount,
        deposit_amount: r.deposit_amount,
        balance_amount: r.balance_amount,
      }, r.price);
      if (mismatches.length > 0) {
        return json({ ok: false, error: "reprice_inconsistent", message: `Internal pricing check failed (${mismatches.join(", ")}). Nothing was saved.` }, 500);
      }
      const { price: _price, ...rest } = r;
      amounts = rest;
      newTotal = r.total_amount;
      delta = r.delta;
    } else {
      let sold: SoldDiscount | null = null;
      if (Number(booking.discount_amount ?? 0) > 0) {
        let snap;
        try {
          snap = await loadLatestSnapshot(supabase, bookingId, { throwOnError: true });
        } catch (snapError) {
          return json({
            ok: false,
            error: "snapshot_read_failed",
            message: `Could not read the sold discount (${snapError instanceof Error ? snapError.message : String(snapError)}). Nothing was saved.`,
          }, 500);
        }
        if (snap?.discount_type && snap.discount_value != null) {
          sold = { type: snap.discount_type, value: Number(snap.discount_value), applies_to: snap.discount_applies_to ?? "base_rental" };
        }
      }
      const d = computeServicesDelta(booking, next, rates, barRates, sold);
      amounts = { ...d, discount_basis: sold ? `${sold.type}:${sold.value}:${sold.applies_to}` : "base_rental_fixed" };
      newTotal = d.new_total;
      delta = d.delta;
    }

    if (action === "preview") return json({ ...base, new_total: newTotal, delta, amounts });

    const expected = Number(body.expected_new_total);
    if (!Number.isFinite(expected) || toCents(expected) !== toCents(newTotal)) {
      return json({
        ok: false,
        error: "price_changed",
        message: `The price changed since the preview (now $${newTotal.toFixed(2)}). Review it again before saving.`,
        new_total: newTotal,
      }, 409);
    }

    const { data: result, error: rpcError } = await supabase.rpc("admin_apply_booking_services", {
      p_booking_id: bookingId,
      p_expected_updated_at: booking.updated_at,
      p_mode: mode.mode,
      p_config: next,
      p_amounts: amounts,
      p_reason: reason,
      p_actor_id: actorId,
    });
    if (rpcError) {
      const userFacing = rpcError.code === "P0001" || rpcError.code === "22023" || rpcError.code === "P0002";
      console.error("[update-booking-services] apply failed:", bookingId, rpcError.message);
      return json({ ok: false, error: "apply_failed", message: userFacing ? rpcError.message : "Could not save the change. Nothing was changed." }, userFacing ? 409 : 500);
    }

    return json({ ...base, new_total: newTotal, delta, amounts, result });
  } catch (error) {
    console.error("[update-booking-services] error:", error);
    return json({ ok: false, error: "internal_error", message: "Could not process the change. Nothing was changed." }, 500);
  }
}));
