import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

const report = vi.hoisted(() => vi.fn());
vi.mock("@/lib/errorReporter", () => ({ reportClientError: report }));

import { createAppQueryClient } from "./queryClient";

// The 11/30 outage: get_staff_bookings failed for every staff member and the
// page looked empty. A failed query must reach the reporter.
function setup() {
  const client = createAppQueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return wrapper;
}

describe("createAppQueryClient", () => {
  it("reports a failed query with its key", async () => {
    const wrapper = setup();
    const { result } = renderHook(
      () => useQuery({ queryKey: ["staff-assigned-bookings"], queryFn: () => Promise.reject(new Error("Cannot read properties of undefined (reading 'rest')")) }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(report).toHaveBeenCalledWith("query", expect.objectContaining({ message: expect.stringContaining("reading 'rest'") }), "staff-assigned-bookings");
  });

  it("reports a failed save", async () => {
    const wrapper = setup();
    const { result } = renderHook(
      () => useMutation({ mutationKey: ["save-report"], mutationFn: () => Promise.reject({ message: "permission denied", code: "42501" }) }),
      { wrapper },
    );
    result.current.mutate();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(report).toHaveBeenCalledWith("mutation", { message: "permission denied", code: "42501" }, "save-report");
  });
});
