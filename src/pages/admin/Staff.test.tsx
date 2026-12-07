/* eslint-disable @typescript-eslint/no-explicit-any -- UI mocks, same pattern as BookingDetail.staffRoles.test.tsx */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// ClickUp 1dfqjx6y5nt (Luis, 2026-12-07): the Staff page is the list of people
// with their role and pay (rate, hourly or flat), editable by the admin.

const updateMock = vi.fn(async () => ({}));
const toastMock = vi.fn();

const staff = [
  { id: "s1", full_name: "Luis Eduardo", email: null, phone: null, role: "Bar Vendor", is_active: true, payroll_type: "hourly", hourly_rate: 50, created_at: "2026-02-05T00:00:00Z" },
  { id: "s2", full_name: "Marielysa Castellano", email: null, phone: null, role: "Custodial", is_active: true, payroll_type: "per_assignment", hourly_rate: 0, created_at: "2026-02-05T00:00:00Z" },
  { id: "s3", full_name: "Giezer Mendoza", email: null, phone: null, role: "Production", is_active: true, payroll_type: "hourly", hourly_rate: 50, created_at: "2026-02-05T00:00:00Z" },
];

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastMock }) }));
vi.mock("@/hooks/useAdminData", () => ({
  useStaffMembers: () => ({ data: staff, isLoading: false }),
  useCreateStaffMember: () => ({ mutateAsync: vi.fn() }),
  useUpdateStaffMember: () => ({ mutateAsync: updateMock }),
}));

// Dialogs render inline (no portal) and only while open.
vi.mock("@/components/ui/dialog", async () => {
  const React = await import("react");
  const Open = React.createContext(false);
  return {
    Dialog: ({ open, children }: any) => React.createElement(Open.Provider, { value: !!open }, children),
    DialogTrigger: ({ children }: any) => children,
    DialogContent: ({ children }: any) =>
      React.useContext(Open) ? React.createElement("div", { role: "dialog" }, children) : null,
    DialogHeader: ({ children }: any) => React.createElement("div", null, children),
    DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  };
});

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

import Staff from "./Staff";

describe("Staff page: role and pay per person", () => {
  beforeEach(() => {
    updateMock.mockClear();
  });

  it("lists each person with the shared role label and how they are paid", () => {
    render(<Staff />);
    const row = (name: string) => screen.getByText(name).closest("tr")!;
    expect(within(row("Luis Eduardo")).getByText("Bartender")).toBeInTheDocument();
    expect(within(row("Luis Eduardo")).getByText("Hourly · $50.00/h")).toBeInTheDocument();
    expect(within(row("Marielysa Castellano")).getByText("Cleaning")).toBeInTheDocument();
    expect(within(row("Marielysa Castellano")).getByText(/Flat · by cleaning type/)).toBeInTheDocument();
    expect(within(row("Giezer Mendoza")).getByText("Production")).toBeInTheDocument();
    // the old stored names are never shown to the office
    expect(screen.queryByText("Bar Vendor")).toBeNull();
    expect(screen.queryByText("Custodial")).toBeNull();
    expect(screen.getAllByText(/Payroll uses the pay set here/).length).toBeGreaterThan(0);
  });

  it("the admin changes a rate by hand and the stored role value is kept", async () => {
    const user = userEvent.setup();
    render(<Staff />);
    const row = screen.getByText("Luis Eduardo").closest("tr")!;
    await user.click(within(row).getByRole("button"));
    const form = within(row).getByRole("dialog");
    const rate = within(form).getByRole("spinbutton");
    await user.clear(rate);
    await user.type(rate, "40");
    await user.click(within(form).getByRole("button", { name: "Update Staff Member" }));
    expect(updateMock).toHaveBeenCalledWith({
      id: "s1",
      updates: expect.objectContaining({ role: "Bar Vendor", payroll_type: "hourly", hourly_rate: 40 }),
    });
  });
});

describe("Staff page: switching pay type", () => {
  it("clears the rate so a flat fee is never saved as an hourly rate", async () => {
    updateMock.mockClear();
    const user = userEvent.setup();
    render(<Staff />);
    const row = screen.getByText("Luis Eduardo").closest("tr")!;
    await user.click(within(row).getByRole("button"));
    const form = within(row).getByRole("dialog");
    await user.click(within(form).getByRole("button", { name: "Per event" }));
    expect(within(form).getByRole("spinbutton")).toHaveValue(null);
    await user.click(within(form).getByRole("button", { name: "Update Staff Member" }));
    expect(updateMock).not.toHaveBeenCalled();
  });
});
