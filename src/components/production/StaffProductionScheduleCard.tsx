import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Clapperboard, Loader2 } from "lucide-react";
import { scheduleStatusLabel } from "@/lib/productionSchedule";
import ProductionScheduleView, { useProductionSchedule } from "./ProductionScheduleView";

/**
 * Production technician view of the guest's run of show (read-only).
 * `hasProduction`: the booking's package or a paid add-on package.
 */
export default function StaffProductionScheduleCard({ bookingId, hasProduction }: { bookingId: string; hasProduction: boolean }) {
  const { data: schedule, isLoading, error } = useProductionSchedule(bookingId, hasProduction);
  if (!hasProduction) return null;

  const status = scheduleStatusLabel({ status: schedule?.status, request_last_sent_at: schedule?.request_last_sent_at });

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <Clapperboard className="h-5 w-5 text-primary" />
            Production Schedule
          </span>
          <Badge variant={schedule?.status === "submitted" ? "default" : "secondary"}>{status.label}</Badge>
        </CardTitle>
        <p className="text-sm text-muted-foreground">What the client wants on the screen, speakers and lights, in order.</p>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex justify-center py-4">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <p className="text-sm text-destructive">Could not load the schedule.</p>
        ) : schedule ? (
          <ProductionScheduleView schedule={schedule} />
        ) : (
          <p className="text-sm text-muted-foreground">The client hasn't started the schedule yet.</p>
        )}
      </CardContent>
    </Card>
  );
}
