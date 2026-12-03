import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import StaffPrepChecklist from "./StaffPrepChecklist";

const mutateAsync = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/useStaffData", () => ({
  useSetPrepCheck: () => ({ mutateAsync, isPending: false }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const noCloths = { tablecloths: false, tablecloth_quantity: 0, tablecloth_color: null, setup_breakdown: false };
// Maribel (OEV-E6CHMR) on 12/03: $75 tablecloth invoice paid, setup + tablecloths invoice still pending.
const maribel = {
  booking: noCloths,
  paid_addons: [{ tablecloths: true, tablecloth_quantity: 10, tablecloth_color: "white", setup_breakdown: false }],
  pending_addons: [{ tablecloths: true, tablecloth_quantity: 10, tablecloth_color: "white", setup_breakdown: true }],
  prep_checks: [],
};

describe("StaffPrepChecklist", () => {
  beforeEach(() => mutateAsync.mockReset().mockResolvedValue({}));

  it("renders nothing when there is nothing to set out", () => {
    const { container } = render(<StaffPrepChecklist bookingId="b1" canTick sources={{ booking: noCloths }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows color, quantity and paid / pending, with no money", () => {
    render(<StaffPrepChecklist bookingId="b1" canTick sources={maribel} />);
    expect(screen.getByText("10 white tablecloths")).toBeInTheDocument();
    expect(screen.getByText("Paid")).toBeInTheDocument();
    expect(screen.getByText("Setup & breakdown (tables and chairs)")).toBeInTheDocument();
    expect(screen.getByText("Pending payment: confirm with the office")).toBeInTheDocument();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
  });

  it("lets cleaning staff tick an item", async () => {
    render(<StaffPrepChecklist bookingId="b1" canTick sources={maribel} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "10 white tablecloths: set out" }));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ bookingId: "b1", item: "tablecloths", done: true }),
    );
  });

  it("is read-only for other roles", () => {
    render(<StaffPrepChecklist bookingId="b1" canTick={false} sources={maribel} />);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByText(/cleaning staff on this event marks/)).toBeInTheDocument();
  });

  it("shows who set it out", () => {
    render(
      <StaffPrepChecklist
        bookingId="b1"
        canTick
        sources={{ ...maribel, prep_checks: [{ item: "tablecloths", done_at: "2026-12-05T22:30:00Z", done_by: "Marielysa Castellano" }] }}
      />,
    );
    expect(screen.getByText("Set out")).toBeInTheDocument();
    expect(screen.getByText(/by Marielysa Castellano/)).toBeInTheDocument();
  });
});
