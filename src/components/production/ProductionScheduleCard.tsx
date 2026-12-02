import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { Clapperboard, Copy, Loader2, Mail } from "lucide-react";
import { scheduleStatusLabel } from "@/lib/productionSchedule";
import ProductionScheduleView, { useProductionSchedule } from "./ProductionScheduleView";

const TONE_CLASS: Record<string, string> = {
  none: "bg-muted text-muted-foreground",
  sent: "bg-blue-100 text-blue-800",
  draft: "bg-amber-100 text-amber-800",
  submitted: "bg-green-100 text-green-800",
};

const SKIP_MESSAGES: Record<string, string> = {
  booking_inactive: "The booking is cancelled or declined.",
  no_production_package: "The booking has no production package.",
  no_email: "The booking has no email address.",
  editing_closed: "Editing already closed (24 hours before the event), so the email was not sent.",
};

function fmt(iso: string | null) {
  if (!iso) return null;
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Admin booking card: status, resend email, copy guest link, full schedule. */
export default function ProductionScheduleCard({ bookingId }: { bookingId: string }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  // bookings.package, or a production package bought later by add-on invoice.
  const { data: productionPackage } = useQuery({
    queryKey: ["production-package", bookingId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("_booking_production_package" as never, { p_booking_id: bookingId } as never);
      if (error) throw error;
      return ((data as unknown as { package?: string } | null)?.package ?? "none") as string;
    },
  });
  const hasProduction = !!productionPackage && productionPackage !== "none";
  const { data: schedule, isLoading, error } = useProductionSchedule(bookingId, hasProduction);
  const [sending, setSending] = useState(false);

  const status = scheduleStatusLabel({ status: schedule?.status, request_last_sent_at: schedule?.request_last_sent_at });

  const send = async () => {
    setSending(true);
    try {
      const { data, error } = await supabase.functions.invoke("send-production-schedule-request", {
        body: { booking_id: bookingId, manual: true },
      });
      if (error) throw error;
      if (data?.status === "sent") {
        toast({ title: "Email sent", description: "The guest got the Production Schedule link." });
      } else if (data?.status === "skipped") {
        toast({
          title: "Email not sent",
          description: SKIP_MESSAGES[data.reason as string] ?? `Skipped: ${data.reason}`,
          variant: "destructive",
        });
      } else {
        throw new Error(data?.reason || data?.error || "Unknown error");
      }
    } catch (e) {
      toast({
        title: "Could not send the email",
        description: e instanceof Error ? e.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      setSending(false);
      await queryClient.invalidateQueries({ queryKey: ["production-schedule", bookingId] });
    }
  };

  const copyLink = async () => {
    if (!schedule?.access_token) return;
    const url = `https://orlandoeventvenue.org/production?t=${schedule.access_token}`;
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: "Link copied", description: "Anyone with this link can edit the schedule. Share it only with the guest." });
    } catch {
      toast({ title: "Copy failed", description: url });
    }
  };

  if (!hasProduction) return null;

  return (
    <Card className="border-l-4 border-l-fuchsia-500">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center justify-between gap-2 text-lg">
          <span className="flex items-center gap-2">
            <Clapperboard className="h-5 w-5 text-fuchsia-500" />
            Production Schedule
          </span>
          <Badge variant="outline" className={`border-transparent ${TONE_CLASS[status.tone]}`}>{status.label}</Badge>
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          What the guest wants on the screen, speakers and lights. The email goes out automatically 7 days before the event once
          the booking is fully paid.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-1 text-sm">
          <div className="flex justify-between gap-3">
            <span className="text-muted-foreground">Email</span>
            <span className="text-right">
              {schedule?.request_last_sent_at
                ? `Sent ${fmt(schedule.request_last_sent_at)}${schedule.request_send_count > 1 ? ` (${schedule.request_send_count}×)` : ""}`
                : "Not sent yet"}
            </span>
          </div>
          {schedule?.submitted_at && (
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Submitted</span>
              <span className="text-right">{fmt(schedule.submitted_at)}</span>
            </div>
          )}
          {schedule?.updated_at && schedule.status !== "not_started" && (
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Last change</span>
              <span className="text-right">{fmt(schedule.updated_at)}</span>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button onClick={send} disabled={sending} variant="outline" size="sm" className="flex-1">
            {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
            {schedule?.request_last_sent_at ? "Resend email to guest" : "Send email to guest"}
          </Button>
          {schedule?.access_token && (
            <Button onClick={copyLink} variant="ghost" size="sm" className="flex-1">
              <Copy className="mr-2 h-4 w-4" /> Copy guest link
            </Button>
          )}
        </div>

        {isLoading ? (
          <div className="flex justify-center py-4">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <p className="text-sm text-destructive">Could not load the schedule.</p>
        ) : schedule ? (
          <ProductionScheduleView schedule={schedule} />
        ) : (
          <p className="text-sm text-muted-foreground">The guest hasn't opened the schedule yet.</p>
        )}
      </CardContent>
    </Card>
  );
}
