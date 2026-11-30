import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Check, Clock, MonitorSpeaker } from "lucide-react";
import { mergeStaffServices, type StaffPaidAddon, type StaffBookingDetail } from "@/lib/staffBooking";

// "What did the client buy, and what does it include?" (OEV Ops, phase 3).
// When a client says "I didn't pay for the basic package", the producer opens
// the booking and sees the package, its hours and everything it includes.
// No prices: staff never see money. Setup, tablecloths and bar stay in
// StaffAddonsPanel; this card is the package only.

type PackageFields = Pick<
  StaffBookingDetail["booking"],
  | "package"
  | "package_start_time"
  | "package_end_time"
  | "setup_breakdown"
  | "tablecloths"
  | "tablecloth_quantity"
  | "bar_package"
  | "bar_package_label"
  | "bar_guest_count"
>;

/** "18:00:00" → "6:00 PM". */
export function formatClock(time: string | null | undefined): string | null {
  if (!time) return null;
  const [h, m] = time.split(":").map(Number);
  if (Number.isNaN(h)) return null;
  const suffix = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m || 0).padStart(2, "0")} ${suffix}`;
}

export default function StaffPackageCard({
  booking,
  paidAddons = [],
}: {
  booking: PackageFields;
  /** get_staff_booking_detail paid_addons, or the older staff_get_paid_addons rows (no bar_guest_count). */
  paidAddons?: Array<Omit<StaffPaidAddon, "bar_guest_count"> & { bar_guest_count?: number | null }>;
}) {
  const services = mergeStaffServices(
    booking,
    paidAddons.map((a) => ({ ...a, bar_guest_count: a.bar_guest_count ?? null })),
  );
  const pkg = services.package;

  return (
    <Card className="border-l-4 border-l-sky-500 bg-sky-500/5">
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <MonitorSpeaker className="h-5 w-5" />
          <span>Production package</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {!pkg ? (
          <p className="text-sm text-muted-foreground">
            No production package. The client did not buy A/V support for this event.
          </p>
        ) : (
          <>
            <div>
              <p className="font-semibold">{pkg.name}</p>
              {pkg.windows.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {pkg.windows.map((w, i) => {
                    const start = formatClock(w.start);
                    const end = formatClock(w.end);
                    return (
                      <li key={`${w.key}-${i}`} className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Clock className="h-4 w-4 shrink-0" />
                        <span>{start && end ? `${start} – ${end}` : "Hours not set"}</span>
                        {pkg.windows.length > 1 && w.key !== pkg.key && (
                          <Badge variant="secondary" className="text-xs">
                            {w.key === "basic" ? "Basic" : w.key === "led" ? "LED Wall" : "Workshop"}
                          </Badge>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-sky-700 mb-2">What it includes</p>
              <ul className="space-y-1.5">
                {pkg.includes.map((item) => (
                  <li key={item} className="flex items-start gap-2 text-sm">
                    <Check className="h-4 w-4 mt-0.5 shrink-0 text-sky-600" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
