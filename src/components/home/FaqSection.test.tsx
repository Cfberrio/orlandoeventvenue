import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import FaqSection from "./FaqSection";

vi.mock("@/hooks/usePricing", () => ({
  usePricing: () => ({
    pricing: { setup_breakdown: 100, tablecloth_rental: 5, tablecloth_cleaning_fee: 25 },
    items: [],
    isLoading: false,
    error: null,
  }),
}));

describe("FaqSection", () => {
  it("renders the five questions", () => {
    render(<FaqSection />);
    expect(screen.getByText("Can we have alcohol at our event?")).toBeInTheDocument();
    expect(screen.getByText("Can I bring my own caterer?")).toBeInTheDocument();
    expect(screen.getByText("Is setup and teardown included?")).toBeInTheDocument();
    expect(screen.getByText("Are tablecloths available?")).toBeInTheDocument();
    expect(screen.getByText("What about parking and load-in?")).toBeInTheDocument();
  });

  it("answers the alcohol question with the bring-your-own + OEV bartender policy", () => {
    render(<FaqSection />);
    fireEvent.click(screen.getByText("Can we have alcohol at our event?"));
    const answer = screen.getByText(/You can bring your own beer, wine or liquor/, { exact: false });
    expect(answer.textContent).toContain("$99/hour, 2-hour minimum");
    expect(answer.textContent).not.toMatch(/\/guest|No outside alcohol/);
  });
});
