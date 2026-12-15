import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import SummaryStep from "./SummaryStep";
import { BARTENDER_ERRORS, FALLBACK_RATES } from "@/lib/bookingPricing";
import type { BookingFormData } from "@/pages/Book";

vi.mock("@/hooks/usePricing", () => ({
  usePricing: () => ({
    pricing: { ...FALLBACK_RATES, bartender_rate: 99, bar_setup: 99 },
    items: [],
    isLoading: false,
    error: null,
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: vi.fn() },
}));

const setup = (over: Partial<BookingFormData> = {}) => {
  const onNext = vi.fn();
  const goToStep = vi.fn();
  render(
    <SummaryStep
      data={{
        bookingType: "hourly",
        date: new Date(2027, 0, 30),
        startTime: "18:00",
        endTime: "23:00",
        numberOfGuests: 40,
        eventType: "birthday-party",
        package: "none",
        alcoholServed: true,
        bartenderStartTime: "19:00",
        bartenderEndTime: "22:00",
        ...over,
      }}
      updateData={vi.fn()}
      onNext={onNext}
      onBack={vi.fn()}
      goToStep={goToStep}
    />,
  );
  return { onNext, goToStep };
};

const continueButton = () => screen.getByRole("button", { name: "Continue to Contact & Policies" });

// Review fix (1dfqjx6yzpd): bartender hours that no longer fit the event (the
// event time changed after step 3) must not reach checkout priced at $0.
describe("SummaryStep: stale bartender hours", () => {
  it("valid bartender hours: no error and Continue works", () => {
    const { onNext } = setup();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(continueButton());
    expect(onNext).toHaveBeenCalled();
  });

  it("hours outside the event: error shown, Continue blocked, button back to step 3", () => {
    const { onNext, goToStep } = setup({ startTime: "14:00", endTime: "18:00" });
    expect(screen.getByRole("alert")).toHaveTextContent(BARTENDER_ERRORS.outside_window);
    fireEvent.click(continueButton());
    expect(onNext).not.toHaveBeenCalled();
    expect(screen.getByText("1 item left: bartender hours")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Fix bartender hours" }));
    expect(goToStep).toHaveBeenCalledWith(3);
  });

  it("alcohol with no hours at all is blocked too", () => {
    const { onNext } = setup({ bartenderStartTime: "", bartenderEndTime: "" });
    expect(screen.getByRole("alert")).toHaveTextContent(BARTENDER_ERRORS.missing);
    fireEvent.click(continueButton());
    expect(onNext).not.toHaveBeenCalled();
  });

  it("daily bookings check against the full-day window", () => {
    const { onNext } = setup({ bookingType: "daily", startTime: "", endTime: "" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(continueButton());
    expect(onNext).toHaveBeenCalled();
  });
});
