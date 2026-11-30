import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { format, addDays } from "date-fns";
import type { PipelineRow } from "@/lib/adminPipeline";

const state = vi.hoisted(() => ({
  value: { data: [] as PipelineRow[] | undefined, isLoading: false, isError: false, isFetching: false, refetch: vi.fn() },
}));
vi.mock("@/hooks/useAdminPipeline", () => ({ useAdminPipeline: () => state.value }));

import Pipeline from "./Pipeline";

const day = (n: number) => format(addDays(new Date(), n), "yyyy-MM-dd");
const row = (id: string, name: string, over: Partial<PipelineRow["booking"]> = {}, alerts: PipelineRow["alerts"] = []): PipelineRow => ({
  booking: {
    id, reservation_number: `OEV-${id}`, full_name: name, company: null, email: `${id}@x.com`,
    event_date: day(5), start_time: "18:00:00", end_time: "23:00:00", event_type: "birthday",
    number_of_guests: 50, lifecycle_status: "pre_event_ready", status: "confirmed", payment_status: "fully_paid",
    booking_origin: "website", balance_amount: 0, balance_paid_at: null, created_at: "2026-11-01T00:00:00Z", ...over,
  },
  alerts,
});

const renderPage = () => render(<MemoryRouter><Pipeline /></MemoryRouter>);

describe("Pipeline page", () => {
  beforeEach(() => {
    state.value = {
      data: [
        row("a1", "Ana Alert", { lifecycle_status: "confirmed" }, [{ code: "staff_pending", label: "1 staff member hasn't answered", tone: "warn" }]),
        row("b2", "Bob Ready", { event_date: day(9) }),
      ],
      isLoading: false, isError: false, isFetching: false, refetch: vi.fn(),
    };
  });

  it("opens on Needs attention with the alert and a link to the full booking", () => {
    renderPage();
    expect(screen.getByRole("button", { name: "Needs attention (1)" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("1 staff member hasn't answered")).toBeInTheDocument();
    expect(screen.queryByText("Bob Ready")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ana Alert/ })).toHaveAttribute("href", "/admin/bookings/a1");
  });

  it("Upcoming lists both, soonest first; search narrows", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Upcoming (2)" }));
    const names = screen.getAllByRole("link").map((l) => l.textContent ?? "");
    expect(names[0]).toContain("Ana Alert");
    expect(names[1]).toContain("Bob Ready");
    fireEvent.change(screen.getByLabelText("Search bookings"), { target: { value: "oev-b2" } });
    expect(screen.queryByText("Ana Alert")).not.toBeInTheDocument();
    expect(screen.getByText("Bob Ready")).toBeInTheDocument();
  });

  it("shows a retry when loading fails", () => {
    state.value = { ...state.value, data: undefined, isError: true };
    renderPage();
    expect(screen.getByText("Couldn't load the pipeline.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(state.value.refetch).toHaveBeenCalled();
  });

  it("empty attention tab says so", () => {
    state.value = { ...state.value, data: [row("b2", "Bob Ready")] };
    renderPage();
    expect(screen.getByText("Nothing needs attention.")).toBeInTheDocument();
  });
});
