import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import CreateAddonInvoiceDialog from "./CreateAddonInvoiceDialog";
import { FALLBACK_RATES } from "@/lib/bookingPricing";

vi.mock("@/hooks/usePricing", () => ({
  usePricing: () => ({
    pricing: { ...FALLBACK_RATES, bartender_rate: 99, bar_setup: 99 },
    items: [],
    isLoading: false,
    error: null,
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: vi.fn() } },
}));

const renderDialog = (over: { alcoholAlreadyBooked?: boolean; barSetupAlreadyBooked?: boolean } = {}) =>
  render(
    <CreateAddonInvoiceDialog
      open
      onOpenChange={vi.fn()}
      bookingId="b1"
      customerEmail="t@example.com"
      customerName="T"
      eventDate="2027-01-30"
      reservationNumber="OEV-TEST01"
      bookingStartTime="18:00:00"
      bookingEndTime="23:00:00"
      onInvoiceCreated={vi.fn()}
      {...over}
    />,
  );

// Review fix (1dfqjx6yzpd): a bartender or Bar Setup already on the booking is
// in its total; the add-on link must not sell it a second time.
describe("CreateAddonInvoiceDialog: bar items already on the booking", () => {
  it("both items can be picked when the booking has neither", () => {
    renderDialog();
    expect(document.getElementById("addon-bartender")).not.toBeDisabled();
    expect(document.getElementById("addon-bar-setup")).not.toBeDisabled();
    expect(screen.queryByText(/already has/)).not.toBeInTheDocument();
    expect(screen.queryByText(/replaces them/)).not.toBeInTheDocument();
  });

  it("bartender hours already booked: checkbox disabled with the Edit services hint", () => {
    renderDialog({ alcoholAlreadyBooked: true });
    expect(document.getElementById("addon-bartender")).toBeDisabled();
    expect(document.getElementById("addon-bar-setup")).not.toBeDisabled();
    expect(
      screen.getByText("This booking already has bartender hours. Change them with Edit services."),
    ).toBeInTheDocument();
  });

  it("Bar Setup already booked: checkbox disabled with the Edit services hint", () => {
    renderDialog({ barSetupAlreadyBooked: true });
    expect(document.getElementById("addon-bar-setup")).toBeDisabled();
    expect(document.getElementById("addon-bartender")).not.toBeDisabled();
    expect(screen.getByText("This booking already has Bar Setup. Change it with Edit services.")).toBeInTheDocument();
  });
});
