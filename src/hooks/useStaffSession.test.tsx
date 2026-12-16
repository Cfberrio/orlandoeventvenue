import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ endSignOut: () => {}, signOut: vi.fn() }));
vi.mock("@/lib/mobile/oevPush", () => ({ oevPush: { retirePushForSignOut: async () => {} } }));
vi.mock("@/integrations/supabase/client", () => {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({
      data: { id: "s1", full_name: "Jordan", email: "j@example.com", role: "Custodial", is_active: true },
      error: null,
    }),
  };
  return {
    supabase: {
      from: () => query,
      auth: {
        getSession: async () => ({ data: { session: { user: { id: "u1" } } } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
        signOut: h.signOut,
      },
    },
  };
});

import { StaffSessionProvider, useStaffSession } from "./useStaffSession";

let logout: () => Promise<void>;
function Probe() {
  const s = useStaffSession();
  logout = s.logout;
  return <p>{s.staffMember ? s.staffMember.full_name : "nobody"}</p>;
}

describe("staff sign out", () => {
  it("keeps the staff member until the session is gone, so the sign-in page never sees a live session", async () => {
    h.signOut.mockImplementation(() => new Promise<void>((resolve) => (h.endSignOut = resolve)));
    render(<StaffSessionProvider><Probe /></StaffSessionProvider>);
    await screen.findByText("Jordan");
    let done!: Promise<void>;
    await act(async () => {
      done = logout();
    });
    expect(h.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(screen.getByText("Jordan")).toBeInTheDocument();
    await act(async () => {
      h.endSignOut();
      await done;
    });
    expect(screen.getByText("nobody")).toBeInTheDocument();
  });
});
