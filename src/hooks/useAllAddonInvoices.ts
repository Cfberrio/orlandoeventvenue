// ClickUp 1dfqjx6x0p9: every add-on invoice on every booking, all statuses,
// for the Invoices tab.
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { AddonInvoiceRowData } from "@/components/admin/AddonInvoiceRow";

export const ADDON_INVOICES_QUERY_KEY = ["admin-addon-invoices"] as const;

export function useAllAddonInvoices() {
  return useQuery({
    queryKey: ADDON_INVOICES_QUERY_KEY,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("booking_addon_invoices" as never)
        .select(
          "id, booking_id, package, package_start_time, package_end_time, setup_breakdown, tablecloths, tablecloth_quantity, tablecloth_color, bar_package, bar_package_label, bar_guest_count, total_amount, processing_fee, total_charged, payment_status, payment_url, created_at, link_created_at, paid_at, voided_at, void_reason, bookings(reservation_number, full_name, email, event_date, status)",
        )
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as AddonInvoiceRowData[];
    },
  });
}
