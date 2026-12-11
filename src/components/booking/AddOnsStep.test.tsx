import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import AddOnsStep from "./AddOnsStep";
import { FALLBACK_RATES } from "@/lib/bookingPricing";

vi.mock("@/hooks/usePricing", () => ({
  usePricing: () => ({
    pricing: { ...FALLBACK_RATES, bartender_rate: 99, bar_setup: 99 },
    items: [],
    isLoading: false,
    error: null,
  }),
}));

const setup = () => {
  const updateData = vi.fn();
  const onNext = vi.fn();
  render(
    <AddOnsStep
      data={{ bookingType: "hourly", startTime: "18:00", endTime: "23:00", numberOfGuests: 40, package: "none" }}
      updateData={updateData}
      onNext={onNext}
      onBack={vi.fn()}
    />,
  );
  return { updateData, onNext };
};

const timeInputs = () => document.querySelectorAll<HTMLInputElement>('input[type="time"]');

describe("AddOnsStep bar (2026-12 policy, 1dfqjx6yzpd)", () => {
  it("shows the alcohol question and Bar Setup, no per-guest packages", () => {
    setup();
    expect(screen.getByText("Will alcohol be served at your event?")).toBeInTheDocument();
    expect(
      screen.getByText("Bring your own beer, wine or liquor. An OEV bartender must serve it: $99/hour, 2-hour minimum."),
    ).toBeInTheDocument();
    expect(screen.getByText("Bar Setup ($99 flat)")).toBeInTheDocument();
    expect(
      screen.getByText(
        "2 high-top cocktail tables, 1 tall serving table/bar, a cooler or drink tubs, and serving utensils. Drinks and ice are not included.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\/guest/)).not.toBeInTheDocument();
  });

  it("alcohol without bartender hours cannot continue", async () => {
    const { onNext } = setup();
    fireEvent.click(screen.getByRole("checkbox", { name: "Will alcohol be served at your event?" }));
    expect(await screen.findByText("Bartender hours")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue to Summary" }));
    expect(
      await screen.findByText("Choose bartender hours: alcohol can only be served by an OEV bartender."),
    ).toBeInTheDocument();
    expect(onNext).not.toHaveBeenCalled();
  });

  it("rejects under 2 hours and hours outside the reservation", async () => {
    const { onNext } = setup();
    fireEvent.click(screen.getByRole("checkbox", { name: "Will alcohol be served at your event?" }));
    await screen.findByText("Bartender hours");
    const [start, end] = Array.from(timeInputs());
    fireEvent.change(start, { target: { value: "19:00" } });
    fireEvent.change(end, { target: { value: "20:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to Summary" }));
    expect(await screen.findByText("Bartender hours must be at least 2 hours.")).toBeInTheDocument();

    fireEvent.change(start, { target: { value: "17:00" } });
    fireEvent.change(end, { target: { value: "20:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to Summary" }));
    expect(await screen.findByText("Bartender hours must fall inside your reservation.")).toBeInTheDocument();
    expect(onNext).not.toHaveBeenCalled();
  });

  it("valid hours continue and are saved", async () => {
    const { onNext, updateData } = setup();
    fireEvent.click(screen.getByRole("checkbox", { name: "Will alcohol be served at your event?" }));
    await screen.findByText("Bartender hours");
    const [start, end] = Array.from(timeInputs());
    fireEvent.change(start, { target: { value: "19:00" } });
    fireEvent.change(end, { target: { value: "22:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to Summary" }));
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
    expect(updateData).toHaveBeenCalledWith(
      expect.objectContaining({ alcoholServed: true, bartenderStartTime: "19:00", bartenderEndTime: "22:00" }),
    );
  });
});
