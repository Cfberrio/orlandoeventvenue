import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import StaffSchedule from "./StaffSchedule";

// ClickUp 1dfqjx6wzvp: Marielysa (Custodial) opened My Schedule → December
// and saw "No bookings assigned to you" while she had 5. The schedule now
// opens on her list of events, with Upcoming / Done only.

const row = (over: Record<string, unknown>) => ({
  id: "b",
  assignment_id: "a",
  reservation_number: "OEV-X",
  event_date: "2026-12-05",
  start_time: "12:00:00",
  end_time: "16:00:00",
  booking_type: "daily",
  event_type: "baby-shower",
  number_of_guests: 40,
  full_name: "Guest",
  package: "none",
  lifecycle_status: "pre_event_ready",
  assignment_role: "Custodial",
  ...over,
});

const bookings = [
  row({ id: "past", assignment_id: "a1", event_date: "2026-11-28", lifecycle_status: "post_event", event_type: "birthday-party" }),
  row({ id: "dec5", assignment_id: "a2", event_date: "2026-12-05" }),
  row({ id: "dec13", assignment_id: "a3", event_date: "2026-12-13", event_type: "graduation-party" }),
];

const assigned = vi.hoisted(() => vi.fn());
const schedule = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/useStaffData", () => ({
  useStaffAssignedBookings: () => assigned(),
  useStaffScheduleData: (from: string, to: string) => schedule(from, to),
}));
vi.mock("@/hooks/useStaffSession", () => ({
  useStaffSession: () => ({ staffMember: { id: "s1", full_name: "Marielysa Castellano", role: "Custodial" } }),
}));

const renderPage = () => render(<MemoryRouter><StaffSchedule /></MemoryRouter>);

describe("StaffSchedule", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T15:00:00Z"));
    assigned.mockReturnValue({ data: bookings, isLoading: false, error: null });
    schedule.mockImplementation((from: string, to: string) => ({
      data: from ? { bookings: bookings.filter((b) => b.event_date >= from && b.event_date <= to) } : undefined,
      isLoading: false,
      error: null,
    }));
  });
  afterEach(() => vi.useRealTimers());

  it("opens on the staff member's events, split into Upcoming and Done", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "Upcoming (2)" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Done" })).toBeInTheDocument();
    expect(screen.getAllByText("Upcoming", { selector: "div" })).toHaveLength(2);
    expect(screen.getAllByText("Done", { selector: "div" })).toHaveLength(1);
  });

  it("never shows the office pipeline statuses", () => {
    renderPage();
    for (const status of ["pre event ready", "post event", "pending", "in progress", "closed review complete", "Legend"]) {
      expect(screen.queryByText(new RegExp(status, "i"))).not.toBeInTheDocument();
    }
  });

  it("an empty month offers a jump to the next event instead of a dead end", () => {
    vi.setSystemTime(new Date("2026-12-03T15:00:00Z"));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Month" }));
    // December has events: the grid shows them.
    expect(screen.getByText(/2 events/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("No events for you in this period.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Go to your next event: Sat, Dec 5/ }));
    expect(screen.getByText(/2 events/)).toBeInTheDocument();
  });

  it("a failed load says so and never looks like an empty schedule", () => {
    const refetch = vi.fn();
    assigned.mockReturnValue({ data: undefined, isLoading: false, error: { message: "boom" }, refetch });
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("We couldn't load your events.");
    expect(screen.queryByText(/No upcoming events/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("a failed background refetch keeps the cached list on screen", () => {
    assigned.mockReturnValue({ data: bookings, isLoading: false, error: { message: "offline" }, refetch: vi.fn() });
    renderPage();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Upcoming (2)" })).toBeInTheDocument();
  });

  it("flips an event to Done when it ends, without a reload", () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    // Dec 5 baby shower ends 16:00 EST = 21:00 UTC.
    vi.setSystemTime(new Date("2026-12-05T20:59:30Z"));
    renderPage();
    expect(screen.getByRole("heading", { name: "Upcoming (2)" })).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(61_000); });
    expect(screen.getByRole("heading", { name: "Upcoming (1)" })).toBeInTheDocument();
  });
});
