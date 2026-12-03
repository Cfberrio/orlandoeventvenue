import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ClipboardList } from "lucide-react";
import { format, parseISO } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import {
  TABLECLOTH_COLORS,
  buildPrepItems,
  normalizeTableclothColor,
  prepStatusLabel,
  type PrepCheck,
  type TableclothSource,
} from "@/lib/tableclothPrep";

type InvoiceRow = TableclothSource & {
  id: string;
  payment_status?: string | null;
  paid_at?: string | null;
  voided_at?: string | null;
  created_at?: string | null;
};

// Generated types predate 20261202120000 (booking_prep_checks, tablecloth_color).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export function useBookingPrepChecks(bookingId: string) {
  return useQuery({
    queryKey: ["booking-prep-checks", bookingId],
    queryFn: async (): Promise<PrepCheck[]> => {
      const { data, error } = await db
        .from("booking_prep_checks")
        .select("item, done_at, staff_members(full_name)")
        .eq("booking_id", bookingId);
      if (error) throw error;
      return ((data ?? []) as Array<{ item: string; done_at: string; staff_members: { full_name: string } | null }>).map(
        (r) => ({ item: r.item, done_at: r.done_at, done_by: r.staff_members?.full_name ?? null }),
      );
    },
    enabled: !!bookingId,
  });
}

/**
 * What staff will see in "Set out before doors open" for this booking
 * (ClickUp 1dfqjx6x0p9), and where the office records the tablecloth color:
 * on the booking and on each tablecloth add-on invoice. Color does not change
 * any price, so this writes the color column only.
 */
export default function AdminPrepCard({
  booking,
  addonInvoices,
}: {
  booking: TableclothSource & { id: string };
  addonInvoices: InvoiceRow[] | undefined;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: checks = [] } = useBookingPrepChecks(booking.id);

  const live = (addonInvoices ?? []).filter((i) => !i.voided_at);
  const paid = live.filter((i) => i.payment_status === "paid");
  const pending = live.filter((i) => i.payment_status === "pending" && !i.paid_at);
  const items = buildPrepItems(booking, paid, pending, checks);

  const colorSources: Array<{ key: string; label: string; table: "bookings" | "booking_addon_invoices"; id: string; color: string | null }> = [];
  if (booking.tablecloths && Number(booking.tablecloth_quantity) > 0) {
    colorSources.push({
      key: `b-${booking.id}`,
      label: `Booking: ${booking.tablecloth_quantity} tablecloths`,
      table: "bookings",
      id: booking.id,
      color: booking.tablecloth_color ?? null,
    });
  }
  for (const inv of [...paid, ...pending]) {
    if (!inv.tablecloths || !(Number(inv.tablecloth_quantity) > 0)) continue;
    const status = inv.payment_status === "paid" ? "paid" : "pending";
    const when = inv.created_at ? ` (${format(parseISO(inv.created_at), "MM/dd")})` : "";
    colorSources.push({
      key: `i-${inv.id}`,
      label: `Add-on invoice${when}, ${status}: ${inv.tablecloth_quantity} tablecloths`,
      table: "booking_addon_invoices",
      id: inv.id,
      color: inv.tablecloth_color ?? null,
    });
  }

  if (items.length === 0 && colorSources.length === 0) return null;

  const setColor = async (src: (typeof colorSources)[number], value: string) => {
    const color = normalizeTableclothColor(value);
    if (!color) return;
    const { error } = await db.from(src.table).update({ tablecloth_color: color }).eq("id", src.id);
    if (error) {
      toast({ title: "Color not saved", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Tablecloth color saved", description: "Staff see it on this event now." });
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["booking", booking.id] }),
      queryClient.invalidateQueries({ queryKey: ["booking-addon-invoices", booking.id] }),
    ]);
  };

  return (
    <Card className="border-l-4 border-l-teal-500">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <ClipboardList className="h-5 w-5 text-teal-600" />
          Staff prep: what they set out
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Staff see this list on the event, with paid or pending. Cleaning staff tick each item when it is set out.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {items.map((item) => (
          <div key={item.key} className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{item.label}</span>
              <Badge
                variant="outline"
                className={
                  item.done
                    ? "bg-green-100 text-green-800 border-green-300"
                    : item.status === "paid"
                      ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                      : "bg-amber-100 text-amber-900 border-amber-300"
                }
              >
                {prepStatusLabel(item)}
              </Badge>
            </div>
            {item.pendingNote && <p className="text-xs text-amber-800">{item.pendingNote}</p>}
            {item.done?.done_at && (
              <p className="text-xs text-muted-foreground">
                Set out {format(parseISO(item.done.done_at), "MM/dd h:mm a")}
                {item.done.done_by ? ` by ${item.done.done_by}` : ""}
              </p>
            )}
          </div>
        ))}

        {colorSources.length > 0 && (
          <div className="pt-3 border-t space-y-2">
            <p className="text-xs text-muted-foreground uppercase tracking-wide">Tablecloth color</p>
            {colorSources.map((src) => (
              <div key={src.key} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">{src.label}</span>
                <Select value={normalizeTableclothColor(src.color) ?? undefined} onValueChange={(v) => setColor(src, v)}>
                  <SelectTrigger className={`w-[150px] ${src.color ? "" : "border-amber-400"}`}>
                    <SelectValue placeholder="Pick color" />
                  </SelectTrigger>
                  <SelectContent>
                    {TABLECLOTH_COLORS.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
