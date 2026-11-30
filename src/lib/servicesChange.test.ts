import { describe, expect, it } from "vitest";
import {
  describeServicesDelta,
  isUnpaidWebsiteBooking,
  servicesEditBlockReason,
  servicesFormError,
  servicesFormFromBooking,
  servicesPayload,
} from "./servicesChange";
import { packageWindowError } from "./packageWindow";
import { isServiceOffered, serviceDescription, serviceLabel } from "./serviceCatalog";
import { catalogSaveError } from "./catalogAdmin";

const booking = {
  booking_origin: "website",
  payment_status: "deposit_paid",
  deposit_paid_at: "2026-11-01T00:00:00Z",
  balance_paid_at: null,
  start_time: "12:00:00",
  end_time: "14:00:00",
  package: "basic",
  package_start_time: "12:00:00",
  package_end_time: "16:00:00",
  setup_breakdown: false,
  tablecloths: true,
  tablecloth_quantity: 3,
  bar_package: "none",
  bar_guest_count: null,
  number_of_guests: 40,
};

describe("Edit services form (E-1)", () => {
  it("prefills from the booking", () => {
    const f = servicesFormFromBooking(booking);
    expect(f).toMatchObject({ package: "basic", package_start_time: "12:00", package_end_time: "16:00", tablecloths: true, tablecloth_quantity: 3, bar_package: "none" });
  });

  it("flags the audit example (event 12-14, package 12-16) before asking for a price", () => {
    const f = servicesFormFromBooking(booking);
    expect(servicesFormError(f, booking)).toMatch(/inside the event window/);
    expect(servicesFormError({ ...f, package_end_time: "14:00" }, booking)).toBeNull();
    expect(packageWindowError({ package: "basic", packageStartTime: "12:00", packageEndTime: "14:00" }, { startTime: "12:00", endTime: "14:00" })).toBeNull();
  });

  it("requires bar guests and a tablecloth count", () => {
    const f = { ...servicesFormFromBooking(booking), package_end_time: "14:00" };
    expect(servicesFormError({ ...f, bar_package: "essential_bar", bar_guest_count: null }, booking)).toMatch(/guest count/);
    expect(servicesFormError({ ...f, tablecloth_quantity: 0 }, booking)).toMatch(/Tablecloths/);
  });

  it("payload drops times without a package and guests without a bar", () => {
    const p = servicesPayload({ ...servicesFormFromBooking(booking), package: "none", bar_package: "none", bar_guest_count: 20 });
    expect(p.package_start_time).toBeNull();
    expect(p.bar_guest_count).toBeNull();
  });

  it("only website bookings that are not cancelled or refunded", () => {
    expect(servicesEditBlockReason(booking)).toBeNull();
    expect(servicesEditBlockReason({ ...booking, booking_origin: "external" })).toMatch(/Configure Production/);
    expect(servicesEditBlockReason({ ...booking, status: "cancelled" })).toMatch(/cancelled/);
    expect(isUnpaidWebsiteBooking(booking)).toBe(false);
    expect(isUnpaidWebsiteBooking({ ...booking, payment_status: "pending", deposit_paid_at: null })).toBe(true);
  });

  it("describes up, down and zero", () => {
    expect(describeServicesDelta(89)).toBe("Guest owes $89.00 more");
    expect(describeServicesDelta(-178)).toBe("Credit owed to the guest: $178.00");
    expect(describeServicesDelta(0)).toBe("No price difference");
  });
});

describe("Catalog text on the booking page (E-2)", () => {
  const rows = [
    { item_key: "package_basic", label: "Basic A/V (new name)", description: "Mics and speakers", is_active: true },
    { item_key: "setup_breakdown", label: "Setup", description: null, is_active: true },
  ];

  it("uses the catalog label and description, with defaults as fallback", () => {
    expect(serviceLabel(rows, "package_basic")).toBe("Basic A/V (new name)");
    expect(serviceDescription(rows, "package_basic")).toBe("Mics and speakers");
    expect(serviceDescription(rows, "setup_breakdown")).toMatch(/furniture setup/);
    expect(serviceLabel([], "package_led")).toBe("LED Package");
  });

  it("hides services that are turned off; shows all when the catalog did not load", () => {
    expect(isServiceOffered(rows, "package_basic")).toBe(true);
    expect(isServiceOffered(rows, "package_led")).toBe(false);
    expect(isServiceOffered([], "package_led")).toBe(true);
  });
});

describe("Pricing page validation (E-2)", () => {
  const base = { item_key: "setup_breakdown", label: "Setup", description: "", price: "299", extra_fee: "0", is_active: true, sort_order: "20" };

  it("accepts a valid edit and rejects bad money", () => {
    expect(catalogSaveError(base)).toBeNull();
    expect(catalogSaveError({ ...base, price: "29.999" })).toMatch(/2 decimals/);
    expect(catalogSaveError({ ...base, price: "-1" })).toMatch(/2 decimals/);
    expect(catalogSaveError({ ...base, label: " " })).toMatch(/Label/);
  });

  it("required items cannot be turned off; deposit stays 1-100", () => {
    expect(catalogSaveError({ ...base, item_key: "cleaning_fee", is_active: false })).toMatch(/cannot|instead/);
    expect(catalogSaveError({ ...base, item_key: "deposit_percentage", price: "150" })).toMatch(/between 1 and 100/);
    expect(catalogSaveError({ ...base, is_active: false })).toBeNull();
  });
});
