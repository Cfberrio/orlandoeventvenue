import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Booking } from "@/hooks/useAdminData";

// --- capture layers -------------------------------------------------------
const toastMock = vi.fn();
const updateMock = vi.fn(() => ({ eq: eqMock }));
const eqMock = vi.fn(async () => ({ error: null }));
const invokeMock = vi.fn(async () => ({ data: {}, error: null }));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ update: updateMock }),
    functions: { invoke: () => invokeMock() },
  },
}));

// Select mock: each option is a button that calls its own Select's
// onValueChange, and the label is shown so the test reads what the office reads.
vi.mock("@/components/ui/select", async () => {
  const React = await import("react");
  const Ctx = React.createContext<(v: string) => void>(() => {});
  return {
    Select: ({ onValueChange, children }: any) =>
      React.createElement(Ctx.Provider, { value: onValueChange ?? (() => {}) }, children),
    SelectTrigger: ({ children }: any) => React.createElement("div", null, children),
    SelectValue: () => null,
    SelectContent: ({ children }: any) => React.createElement("div", null, children),
    SelectItem: ({ value, children }: any) => {
      const set = React.useContext(Ctx);
      return React.createElement("button", { type: "button", "data-value": value, onClick: () => set(value) }, children);
    },
  };
});

vi.mock("@/components/admin/CreateAddonInvoiceDialog", () => ({ default: () => null }));
vi.mock("@/components/admin/EventHoursEditDialog", () => ({ default: () => null }));
vi.mock("@/components/admin/StaffHoursEditDialog", () => ({ default: () => null }));
vi.mock("@/components/admin/BarServiceCard", () => ({ default: () => null }));
vi.mock("@/components/admin/BookingStaffingCard", () => ({ default: () => null }));
vi.mock("@/components/admin/PreEventReadinessCard", () => ({ default: () => null }));

vi.mock("@/hooks/usePricing", () => ({
  usePricing: () => ({ pricing: { processing_fee: 3.5 } }),
}));

const createMock = vi.fn(async (_payload: Record<string, unknown>) => ({}));
const STAFF = [
  { id: "s_bar", full_name: "Luis Eduardo", role: "Bar Vendor", email: "bar@example.com" },
  { id: "s_cus", full_name: "Marielysa Castellano", role: "Custodial", email: "c@example.com" },
  { id: "s_ast", full_name: "Luis Torres", role: "Assistant", email: "a@example.com" },
];
vi.mock("@/hooks/useAdminData", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@/hooks/useAdminData");
  return {
    ...actual,
    useBooking: () => ({ data: currentBooking, isLoading: false }),
    useBookingStaffAssignments: () => ({ data: [] }),
    useBookingHostReports: () => ({ data: [] }),
    useBookingCleaningReports: () => ({ data: [] }),
    useBookingReviews: () => ({ data: [] }),
    useBookingAttachments: () => ({ data: [] }),
    useBookingAddonInvoices: () => ({ data: [], refetch: vi.fn() }),
    useUpdateBooking: () => ({ mutateAsync: vi.fn() }),
    useCreateStaffAssignment: () => ({ mutateAsync: createMock, isPending: false }),
    useStaffMembers: () => ({ data: STAFF }),
    useBookingEvents: () => ({ data: [] }),
    useBookingMaintenanceTickets: () => ({ data: [] }),
  };
});

import BookingDetail from "./BookingDetail";

// --- fixtures -------------------------------------------------------------
let currentBooking: Booking;

function makeBooking(overrides: Partial<Booking> = {}): Booking {
  return {
    id: "bk_1",
    reservation_number: "OEV-1001",
    event_date: "2026-08-01",
    start_time: "09:00:00",
    end_time: "23:00:00",
    booking_type: "hourly",
    number_of_guests: 40,
    event_type: "party",
    event_type_other: null,
    client_notes: null,
    package: "led",
    // Preset a 2-hour production window (below the old 4-hour minimum).
    package_start_time: "10:00:00",
    package_end_time: "12:00:00",
    setup_breakdown: false,
    tablecloths: false,
    tablecloth_quantity: 0,
    base_rental: 1000,
    cleaning_fee: 150,
    package_cost: 0,
    optional_services: 0,
    taxes_fees: 0,
    total_amount: 1150,
    deposit_amount: 500,
    balance_amount: 650,
    discount_amount: null,
    discount_code: null,
    payment_status: "deposit_paid",
    deposit_paid_at: null,
    balance_paid_at: null,
    full_name: "Jane Doe",
    email: "jane@example.com",
    phone: "555-0100",
    company: null,
    status: "confirmed",
    lifecycle_status: "confirmed",
    lead_source: null,
    pre_event_ready: "false",
    host_report_step: null,
    created_at: "2026-07-01T00:00:00Z",
    booking_origin: "external",
    policy_id: "pol_1",
    beer_wine_service: false,
    bar_package: "none",
    ...overrides,
  } as Booking;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/admin/bookings/bk_1?tab=staff"]}>
        <Routes>
          <Route path="/admin/bookings/:id" element={<BookingDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}


// ClickUp 1dfqjx6y5nt: the dropdown had no Bartender and said Custodial.
function roleButtons() {
  const form = screen.getByText("Add New Assignment").parentElement as HTMLElement;
  return within(form);
}

describe("BookingDetail Staff tab: Add New Assignment roles", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentBooking = makeBooking({ reservation_number: "OEV-HAW76H", package: "none", bar_package: "none" });
  });

  it("offers Production, Cleaning, Assistant, Bartender (no Custodial)", async () => {
    renderPage();
    await screen.findByText("Add New Assignment");
    const f = roleButtons();
    const roles = ["Production", "Cleaning", "Assistant", "Bartender"].map((l) => f.getByRole("button", { name: l }));
    expect(roles.map((b) => b.getAttribute("data-value"))).toEqual(["Production", "Custodial", "Assistant", "Bar Vendor"]);
    expect(f.queryByRole("button", { name: "Custodial" })).toBeNull();
  });

  it("picking a Bar Vendor defaults the role to Bartender and saves Bar Vendor / other", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Add New Assignment");
    const f = roleButtons();
    await user.click(f.getByRole("button", { name: /Luis Eduardo \(Bar Vendor\)/ }));
    await user.click(f.getByRole("button", { name: /Add Staff/ }));
    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({ booking_id: "bk_1", staff_id: "s_bar", assignment_role: "Bar Vendor", assignment_type: "other" }),
    );
    expect(createMock.mock.calls[0][0]).not.toHaveProperty("cleaning_type");
  });

  it("Cleaning needs a cleaning type and saves Custodial / cleaning, whoever the person is", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Add New Assignment");
    const f = roleButtons();
    await user.click(f.getByRole("button", { name: /Luis Torres \(Assistant\)/ }));
    await user.click(f.getByRole("button", { name: "Cleaning" }));
    await user.click(f.getByRole("button", { name: /Add Staff/ }));
    expect(createMock).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: "Cleaning Type required for a Cleaning assignment" }));
    await user.click(f.getByRole("button", { name: /Regular Cleaning/ }));
    await user.click(f.getByRole("button", { name: /Add Staff/ }));
    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({ staff_id: "s_ast", assignment_role: "Custodial", assignment_type: "cleaning", cleaning_type: "regular" }),
    );
  });

  it("a role picked first is kept when the person is picked after", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Add New Assignment");
    const f = roleButtons();
    await user.click(f.getByRole("button", { name: "Bartender" }));
    await user.click(f.getByRole("button", { name: /Luis Torres \(Assistant\)/ }));
    await user.click(f.getByRole("button", { name: /Add Staff/ }));
    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    expect(createMock.mock.calls[0][0]).toMatchObject({ staff_id: "s_ast", assignment_role: "Bar Vendor", assignment_type: "other" });
  });

  it("a Custodial person assigned as Production is not stored as a cleaning job", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Add New Assignment");
    const f = roleButtons();
    await user.click(f.getByRole("button", { name: /Marielysa Castellano \(Custodial\)/ }));
    await user.click(f.getByRole("button", { name: "Production" }));
    await user.click(f.getByRole("button", { name: /Add Staff/ }));
    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    const payload = createMock.mock.calls[0][0] as Record<string, unknown>;
    expect(payload).toMatchObject({ assignment_role: "Production", assignment_type: "other" });
    expect(payload).not.toHaveProperty("cleaning_type");
  });

  it("with bar service, the bartender is sent to the Bar Service card", async () => {
    currentBooking = makeBooking({ bar_package: "beer_wine" } as any);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Add New Assignment");
    const f = roleButtons();
    await user.click(f.getByRole("button", { name: /Luis Eduardo \(Bar Vendor\)/ }));
    expect(f.getByText(/assign the bartender in the Bar Service card/)).toBeInTheDocument();
    expect(f.getByRole("button", { name: /Add Staff/ })).toBeDisabled();
    expect(createMock).not.toHaveBeenCalled();
  });
});
