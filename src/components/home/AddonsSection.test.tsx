import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import AddonsSection from "./AddonsSection";

vi.mock("@/hooks/usePricing", () => ({
  usePricing: () => ({
    pricing: {
      package_basic: 79,
      package_led: 99,
      package_workshop: 149,
      setup_breakdown: 100,
      tablecloth_rental: 5,
      tablecloth_cleaning_fee: 25,
    },
    items: [],
    isLoading: false,
    error: null,
  }),
}));

describe("AddonsSection", () => {
  it("renders production packages with hourly prices", () => {
    render(<AddonsSection />);
    expect(screen.getByText("Basic A/V Package")).toBeInTheDocument();
    expect(screen.getByText("$79/hr")).toBeInTheDocument();
    expect(screen.getByText("$149/hr")).toBeInTheDocument();
  });

  it("renders the bartender and bar setup tiles, no per-guest packages, and extras", () => {
    render(<AddonsSection />);
    expect(screen.getByText("OEV Bartender")).toBeInTheDocument();
    expect(screen.getByText("$99/hour, 2-hour minimum")).toBeInTheDocument();
    expect(screen.getByText("Required when alcohol is served.")).toBeInTheDocument();
    expect(screen.getByText("Bar Setup")).toBeInTheDocument();
    expect(screen.getByText("$99 flat")).toBeInTheDocument();
    expect(screen.getByText("Food, vendors and decor are free to bring.")).toBeInTheDocument();
    expect(screen.queryByText(/\/guest/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No outside alcohol/)).not.toBeInTheDocument();
    expect(screen.getByText("Setup & breakdown")).toBeInTheDocument();
    expect(screen.getByText("$5/ea + $25 cleaning")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add to My Booking" })).toHaveAttribute(
      "href",
      "/book",
    );
  });
});
