import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const h = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: h.rpc } }));
vi.mock("@/hooks/usePricing", async (orig) => ({
  ...(await orig<typeof import("@/hooks/usePricing")>()),
  usePricingAdmin: () => ({
    isLoading: false,
    data: [{ id: "1", category: "fee", item_key: "deposit_percentage", label: "Deposit Percentage", description: null, price: 50, price_unit: "percentage", extra_fee: 0, is_active: true, sort_order: 1 }],
  }),
}));

import Pricing from "./Pricing";

beforeEach(() => h.rpc.mockReset().mockResolvedValue({ error: null }));

const open = () => {
  render(<QueryClientProvider client={new QueryClient()}><Pricing /></QueryClientProvider>);
  const row = screen.getByText("Deposit Percentage").closest("tr") ?? document.body;
  const buttons = row.querySelectorAll<HTMLButtonElement>("button:not([role=switch])");
  fireEvent.click(buttons[buttons.length - 1]);
  return screen.getByRole("button", { name: /^update/i });
};

it("saves the deposit percentage", async () => {
  fireEvent.click(open());
  await waitFor(() => expect(h.rpc).toHaveBeenCalledWith("admin_update_catalog_item", expect.objectContaining({ p_price: 50 })));
});

it("says why a deposit of 0 is refused", async () => {
  const save = open();
  fireEvent.change(screen.getByDisplayValue("50"), { target: { value: "0" } });
  fireEvent.click(save);
  expect(await screen.findByText("Deposit percentage must be between 1 and 100.")).toBeInTheDocument();
  expect(h.rpc).not.toHaveBeenCalled();
});
