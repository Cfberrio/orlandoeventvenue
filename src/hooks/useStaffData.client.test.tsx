import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

// Runs the staff hooks against a REAL supabase-js client whose network is
// stubbed. Mocking supabase.rpc would have hidden the 11/30 bug (a detached
// rpc threw "Cannot read properties of undefined (reading 'rest')" for every
// staff member until 12/3, ClickUp 1dfqjx6wzvp). Here the real client runs,
// so any binding or call-shape mistake fails the test.

const calls = vi.hoisted(() => [] as Array<{ url: string; body: unknown }>);

vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    const fn = url.split("/rpc/")[1]?.split("?")[0];
    const payload =
      fn === "get_staff_bookings"
        ? [{ booking_id: "b1", event_date: "2026-12-05", start_time: "12:00:00", end_time: "16:00:00", event_type: "baby-shower", number_of_guests: 40, full_name: "Guest", lifecycle_status: "pre_event_ready", package: "none", assignment_id: "a1", assignment_role: "Custodial" }]
        : fn === "staff_get_paid_addons"
          ? []
          : null;
    return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  return {
    supabase: createClient("http://localhost:54321", "anon-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchStub as typeof fetch },
    }),
  };
});

vi.mock("@/hooks/useStaffSession", () => ({
  useStaffSession: () => ({ staffMember: { id: "s1", full_name: "Test", role: "Custodial" } }),
}));

import {
  useStaffAssignedBookings,
  useStaffScheduleData,
  useStaffBookingDetail,
  useStaffPaidAddons,
} from "./useStaffData";

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

async function settle<T extends { isSuccess: boolean; isError: boolean; error: unknown }>(result: { current: T }) {
  await waitFor(() => expect(result.current.isSuccess || result.current.isError).toBe(true));
  expect(result.current.error).toBeNull();
  return result.current;
}

describe("staff hooks against the real supabase client", () => {
  beforeEach(() => calls.splice(0));

  it("useStaffAssignedBookings calls get_staff_bookings and maps rows", async () => {
    const { result } = renderHook(() => useStaffAssignedBookings(), { wrapper });
    const r = await settle(result);
    expect(r.data?.[0]).toMatchObject({ id: "b1", assignment_role: "Custodial" });
    expect(calls[0].url).toContain("/rest/v1/rpc/get_staff_bookings");
    expect(calls[0].body).toEqual({ p_from: null, p_to: null });
  });

  it("useStaffScheduleData sends the date range", async () => {
    const { result } = renderHook(() => useStaffScheduleData("2026-12-01", "2026-12-31"), { wrapper });
    const r = await settle(result);
    expect(r.data?.bookings).toHaveLength(1);
    expect(calls[0].body).toEqual({ p_from: "2026-12-01", p_to: "2026-12-31" });
  });

  it("useStaffBookingDetail calls get_staff_booking_detail", async () => {
    const { result } = renderHook(() => useStaffBookingDetail("b1"), { wrapper });
    const r = await settle(result);
    expect(r.data).toBeNull();
    expect(calls[0].url).toContain("/rest/v1/rpc/get_staff_booking_detail");
    expect(calls[0].body).toEqual({ p_booking_id: "b1" });
  });

  it("useStaffPaidAddons calls staff_get_paid_addons", async () => {
    const { result } = renderHook(() => useStaffPaidAddons("b1"), { wrapper });
    const r = await settle(result);
    expect(r.data).toEqual([]);
    expect(calls[0].url).toContain("/rest/v1/rpc/staff_get_paid_addons");
  });
});
