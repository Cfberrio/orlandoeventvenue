import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { Clapperboard, Loader2, Mail } from "lucide-react";
import {
  PRODUCER_REMINDER_COOLDOWN_HOURS,
  formatScheduleTime as fmt,
  reminderBlockedReason,
  scheduleStatusLabel,
} from "@/lib/productionSchedule";
import ProductionScheduleView, { useProductionSchedule } from "./ProductionScheduleView";

const SKIP_MESSAGES: Record<string, string> = {
  booking_inactive: "The booking is cancelled.",
  no_production_package: "This booking has no production package.",
  no_email: "The booking has no client email. Call the office: (407) 974-5979.",
  editing_closed: "Editing already closed (24 hours before the event), so the reminder was not sent.",
  already_submitted: "The client already submitted the schedule.",
  recently_sent: `The client already got this email in the last ${PRODUCER_REMINDER_COOLDOWN_HOURS} hours.`,
};

/**
 * Production technician view of the guest's run of show (read-only).
 * `hasProduction`: the booking's package or a paid add-on package.
 * `canRemind`: the viewer is the producer on this booking (Luis 2026-12-07):
 * they can email the client the schedule link without going through the office.
 */
export default function StaffProductionScheduleCard({
  bookingId,
  hasProduction,
  canRemind = false,
}: {
  bookingId: string;
  hasProduction: boolean;
  canRemind?: boolean;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: schedule, isLoading, error } = useProductionSchedule(bookingId, hasProduction);
  const [sending, setSending] = useState(false);
  if (!hasProduction) return null;

  const status = scheduleStatusLabel({ status: schedule?.status, request_last_sent_at: schedule?.request_last_sent_at });
  const blocked =
    schedule?.status === "submitted" ? "The client already submitted the schedule." : reminderBlockedReason(schedule);

  const remind = async () => {
    setSending(true);
    try {
      const { data, error } = await supabase.functions.invoke("send-production-schedule-request", {
        // manual: an admin using the staff portal gets the office's manual send;
        // the producer path ignores it (always manual + cooldown).
        body: { booking_id: bookingId, manual: true },
      });
      if (error) {
        // functions.invoke hides the body of a non-2xx answer.
        const ctx = (error as { context?: Response }).context;
        const body = ctx && typeof ctx.json === "function" ? await ctx.json().catch(() => null) : null;
        throw new Error(body?.error || body?.reason || error.message);
      }
      if (data?.status === "sent") {
        toast({ title: "Reminder sent", description: "The client got an email with the link to their Production Schedule." });
      } else if (data?.status === "skipped") {
        toast({
          title: "Reminder not sent",
          description: SKIP_MESSAGES[data.reason as string] ?? `Not sent: ${data.reason}`,
          variant: "destructive",
        });
      } else {
        throw new Error(data?.reason || data?.error || "Unknown error");
      }
    } catch (e) {
      toast({
        title: "Could not send the reminder",
        description: e instanceof Error ? e.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      setSending(false);
      await queryClient.invalidateQueries({ queryKey: ["production-schedule", bookingId] });
    }
  };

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
      <CardContent className="space-y-4">
        {canRemind && (
          <div className="space-y-1.5 rounded-md border bg-muted/40 p-3">
            <Button onClick={remind} disabled={sending || !!blocked} variant="outline" size="sm" className="w-full">
              {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
              Remind client to fill out the schedule
            </Button>
            <p className="text-xs text-muted-foreground">
              {blocked ??
                (schedule?.request_last_sent_at
                  ? `Last email to the client: ${fmt(schedule.request_last_sent_at)}.`
                  : "Emails the client the link to their schedule page.")}
            </p>
          </div>
        )}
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
