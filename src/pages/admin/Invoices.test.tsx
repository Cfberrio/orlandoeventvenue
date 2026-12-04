import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// ClickUp 1dfqjx6x0p9: add-on invoices sent from a booking show on the
// Invoices tab with every status, in the same table, and count in the tiles.

const data = vi.hoisted(() => ({
  invoices: [
    {
      id: "s1", invoice_number: "INV-AAA111", title: "Monthly lease", description: null, amount: 100, subtotal: null,
      discount_type: null, discount_value: null, discount_amount: null, processing_fee: 3.75, total_charged: 103.75,
      customer_email: "lease@x.com", customer_name: "Lessee", payment_status: "paid", payment_url: null,
      paid_at: "2026-12-01T15:00:00Z", created_at: "2026-12-01T12:00:00Z", line_items: null, is_recurring: false,
      recurring_active: false, recurring_interval_days: null, recurring_next_send_at: null, recurring_parent_id: null,
      recurring_day_of_month: null, recurring_last_sent_at: null, recurring_template_only: false,
    },
  ],
  addons: [
    {
      id: "a-void", booking_id: "bk1", package: "none", setup_breakdown: true, tablecloths: true, tablecloth_quantity: 10,
      tablecloth_color: "white", total_amount: 374, processing_fee: 14.03, total_charged: 388.03, payment_status: "void",
      payment_url: null, created_at: "2026-12-02T17:02:12Z", link_created_at: null, paid_at: null,
      voided_at: "2026-12-04T16:31:02Z", void_reason: "Sent by mistake",
      bookings: { reservation_number: "OEV-E6CHMR", full_name: "Maribel Perez", email: "m@x.com", event_date: "2026-12-05", status: "confirmed" },
    },
    {
      id: "a-paid", booking_id: "bk1", package: "none", setup_breakdown: false, tablecloths: true, tablecloth_quantity: 10,
      tablecloth_color: "white", total_amount: 75, processing_fee: 2.81, total_charged: 77.81, payment_status: "paid",
      payment_url: null, created_at: "2026-12-02T17:02:30Z", link_created_at: null, paid_at: "2026-12-02T17:08:26Z",
      voided_at: null, void_reason: null,
      bookings: { reservation_number: "OEV-E6CHMR", full_name: "Maribel Perez", email: "m@x.com", event_date: "2026-12-05", status: "confirmed" },
    },
  ],
}));

vi.mock("@/integrations/supabase/client", () => {
  const chain = (rows: unknown[]) => {
    const result = Promise.resolve({ data: rows, error: null });
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "is", "neq"]) q[m] = () => q;
    q.order = () => result;
    return q;
  };
  return {
    supabase: {
      from: (table: string) => chain(table === "booking_addon_invoices" ? data.addons : data.invoices),
      functions: { invoke: vi.fn() },
    },
  };
});

vi.mock("@/components/admin/CreateInvoiceDialog", () => ({ default: () => null }));
vi.mock("@/components/admin/EditRecurringDayDialog", () => ({ default: () => null }));

import Invoices from "./Invoices";

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <Invoices />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe("Invoices tab shows invoices sent from bookings", () => {
  it("lists paid and void add-on invoices next to standalone ones, newest first", async () => {
    renderPage();
    const paidRow = (await screen.findByText("Tablecloths (10, white)")).closest("tr")!;
    expect(within(paidRow).getByText("Paid")).toBeInTheDocument();
    expect(within(paidRow).getByRole("link", { name: "OEV-E6CHMR" })).toHaveAttribute("href", "/admin/bookings/bk1");
    expect(within(paidRow).getByText("$77.81")).toBeInTheDocument();

    const voidRow = screen.getByText("Setup & Breakdown + Tablecloths (10, white)").closest("tr")!;
    expect(within(voidRow).getByText("Void")).toBeInTheDocument();
    expect(within(voidRow).getByText("Sent by mistake")).toBeInTheDocument();
    expect(within(voidRow).queryByTitle("Void add-on invoice")).not.toBeInTheDocument();

    const order = screen.getAllByRole("row").slice(1).map((r) => r.textContent ?? "");
    expect(order[0]).toContain("Tablecloths (10, white)");
    expect(order[2]).toContain("INV-AAA111");
  });

  it("counts paid add-ons in Paid and Revenue", async () => {
    renderPage();
    await screen.findByText("Tablecloths (10, white)");
    expect(screen.getByText("$181.56")).toBeInTheDocument();
    expect(screen.getByText("incl. $77.81 from bookings")).toBeInTheDocument();
    expect(screen.getByText("1 from bookings")).toBeInTheDocument();
  });

  it("filters by source", async () => {
    renderPage();
    await screen.findByText("Tablecloths (10, white)");
    fireEvent.click(screen.getByRole("button", { name: "From bookings (2)" }));
    expect(screen.queryByText("INV-AAA111")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Standalone (1)" }));
    expect(screen.getByText("INV-AAA111")).toBeInTheDocument();
    expect(screen.queryByText("Tablecloths (10, white)")).not.toBeInTheDocument();
  });
});
