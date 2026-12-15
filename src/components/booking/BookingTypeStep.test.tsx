import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({ slots: [] as unknown[], blocks: [] as unknown[], blackouts: [] as unknown[] }));

vi.mock("@/hooks/useBookedDates", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useBookedDates")>()),
  useBookedDates: () => ({ data: h.slots, isLoading: false }),
  useAvailabilityBlocksForCalendar: () => ({ data: h.blocks, isLoading: false }),
  useBlackoutDates: () => ({ data: h.blackouts, isLoading: false }),
}));
vi.mock("@/hooks/usePricing", () => ({ usePricing: () => ({ pricing: { hourly_rate: 139, daily_rate: 899 } }) }));

import BookingTypeStep from "./BookingTypeStep";
import { isDateClosedForType, type AvailabilityBlock, type BookedSlot } from "@/hooks/useBookedDates";

const hourly = (date: string, start_time: string, end_time: string): AvailabilityBlock => ({
  id: date + start_time, block_type: "hourly", start_date: date, end_date: date, start_time, end_time,
});
// Wed Feb 3 2027 (D&R 5 PM-4 AM), Sun Feb 7 2027 (FCG 7 AM-12 PM)
const WED = new Date(2027, 1, 3);
const SUN = new Date(2027, 1, 7);
const LEASES = [
  hourly("2027-02-03", "00:00:00", "04:00:00"),
  hourly("2027-02-03", "17:00:00", "23:59:00"),
  hourly("2027-02-07", "07:00:00", "12:00:00"),
];

const show = (data: Record<string, unknown>) => {
  const onNext = vi.fn();
  render(<BookingTypeStep data={data} updateData={vi.fn()} onNext={onNext} />);
  return onNext;
};
const next = () => screen.getByRole("button", { name: /continue/i });

beforeEach(() => {
  h.slots = [];
  h.blocks = LEASES;
  h.blackouts = [];
});

describe("BookingTypeStep availability", () => {
  it.each([
    ["D&R evening", WED, "13:00", "18:00"],
    ["D&R last hours of the night", WED, "19:00", "23:30"],
    ["D&R early morning", WED, "01:00", "05:00"],
    ["FCG Sunday morning", SUN, "08:00", "12:00"],
  ])("stops %s at step 1", async (_n, date, startTime, endTime) => {
    const onNext = show({ bookingType: "hourly", date, startTime, endTime });
    expect(await screen.findByText(/not available during this time/i)).toBeInTheDocument();
    fireEvent.click(next());
    expect(await screen.findByText("Please choose an available time range.")).toBeInTheDocument();
    expect(onNext).not.toHaveBeenCalled();
  });

  it.each([
    ["Wednesday daytime up to 5 PM", WED, "12:00", "17:00"],
    ["Sunday from noon", SUN, "12:00", "16:00"],
  ])("still sells %s", async (_n, date, startTime, endTime) => {
    const onNext = show({ bookingType: "hourly", date, startTime, endTime });
    expect(next()).toBeEnabled();
    fireEvent.click(next());
    await waitFor(() => expect(onNext).toHaveBeenCalled());
  });

  it("stops a full day on a date with lease hours", async () => {
    const onNext = show({ bookingType: "daily", date: WED });
    expect(await screen.findByText(/not available for a full day/i)).toBeInTheDocument();
    fireEvent.click(next());
    expect(await screen.findByText(/^Please choose another date/)).toBeInTheDocument();
    expect(onNext).not.toHaveBeenCalled();
  });

  it("stops a blackout date", async () => {
    h.blackouts = [{ start_date: "2027-02-05", end_date: "2027-02-05" }];
    show({ bookingType: "hourly", date: new Date(2027, 1, 5), startTime: "10:00", endTime: "14:00" });
    expect(await screen.findByText(/not available during this time/i)).toBeInTheDocument();
  });
});

describe("isDateClosedForType", () => {
  const party: BookedSlot = { event_date: "2027-02-06", booking_type: "hourly", start_time: "12:00", end_time: "16:00" };
  const SAT = new Date(2027, 1, 6);
  it("keeps lease days pickable for hourly, closed for daily", () => {
    expect(isDateClosedForType(WED, "hourly", [], LEASES)).toBe(false);
    expect(isDateClosedForType(WED, "daily", [], LEASES)).toBe(true);
  });
  it("an hourly booking closes the date for daily only", () => {
    expect(isDateClosedForType(SAT, "hourly", [party])).toBe(false);
    expect(isDateClosedForType(SAT, "daily", [party])).toBe(true);
  });
  it("a daily block closes both", () => {
    const b: AvailabilityBlock = { id: "x", block_type: "daily", start_date: "2027-02-05", end_date: "2027-02-06", start_time: null, end_time: null };
    expect(isDateClosedForType(SAT, "hourly", [], [b])).toBe(true);
    expect(isDateClosedForType(SAT, "daily", [], [b])).toBe(true);
  });
});
