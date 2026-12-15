import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useUpdateStaffAssignment, type StaffAssignment } from "@/hooks/useAdminData";
import { getAssignmentHours, isValidTimeRange, toTimeInputValue } from "@/lib/assignmentHours";
import { errorText } from "@/lib/staffPortal";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

interface Props {
  assignment: StaffAssignment;
  bookingId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function StaffHoursEditDialog({ assignment, bookingId, open, onOpenChange }: Props) {
  const { toast } = useToast();
  const { mutateAsync, isPending } = useUpdateStaffAssignment();
  const [start, setStart] = useState(toTimeInputValue(assignment.scheduled_start_time));
  const [end, setEnd] = useState(toTimeInputValue(assignment.scheduled_end_time));

  // check feature
  const check = useCheckFeature([
    { name: "start", ok: (!start && !end) || !!start, label: "start time", message: "Please choose a start time or clear both times." },
    { name: "end", ok: (!start && !end) || (!!end && isValidTimeRange(start, end)), label: "end time", message: "Please choose an end time after the start time." },
  ]);

  // Reseed on open so a reopened dialog never shows a stale draft.
  useEffect(() => {
    if (open) {
      check.reset();
      setStart(toTimeInputValue(assignment.scheduled_start_time));
      setEnd(toTimeInputValue(assignment.scheduled_end_time));
    }
  }, [open, assignment, check.reset]);

  const inherited = getAssignmentHours({
    scheduledStartTime: null,
    scheduledEndTime: null,
    assignmentRole: assignment.assignment_role,
    packageName: assignment.booking?.package ?? null,
    packageStartTime: assignment.booking?.package_start_time ?? null,
    packageEndTime: assignment.booking?.package_end_time ?? null,
    bookingStartTime: assignment.booking?.start_time ?? null,
    bookingEndTime: assignment.booking?.end_time ?? null,
  });

  // ST2-09: completed work gets its unpaid pay line rebuilt from the new
  // hours; a paid line is never changed, so say so.
  const notifyPay = (result: { completed?: boolean; paidLocked?: boolean } | undefined, title: string) => {
    if (result?.paidLocked) {
      toast({
        title: `${title}, but pay was not changed`,
        description: "This work is already marked paid. Add a bonus or deduction in Payroll if the amount must change.",
        variant: "destructive",
      });
    } else if (result?.completed) {
      toast({ title, description: "The unpaid pay line was recalculated from these hours." });
    } else {
      toast({ title });
    }
  };

  const save = async () => {
    if (isPending) return;
    if (!check.run()) return;
    if (!isValidTimeRange(start, end)) {
      return;
    }
    try {
      const result = await mutateAsync({ id: assignment.id, bookingId, scheduledStartTime: start, scheduledEndTime: end });
      notifyPay(result, "Staff hours updated");
      onOpenChange(false);
    } catch (e) {
      toast({ title: "Could not update", description: errorText(e, "Try again."), variant: "destructive" });
    }
  };

  const reset = async () => {
    try {
      const result = await mutateAsync({ id: assignment.id, bookingId, scheduledStartTime: null, scheduledEndTime: null });
      notifyPay(result, "Hours reset to the event schedule");
      onOpenChange(false);
    } catch (e) {
      toast({ title: "Could not reset", description: errorText(e, "Try again."), variant: "destructive" });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit staff hours</DialogTitle>
          <DialogDescription>Give this staff member their own schedule. Leave empty to inherit the event schedule.</DialogDescription>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          Inherited from the event: {inherited.start?.slice(0, 5)} to {inherited.end?.slice(0, 5)}
        </p>
        <div className="grid grid-cols-2 gap-4">
          <CheckField check={check} name="start" className="space-y-2">
            <Label htmlFor="staff-start">Start</Label>
            <Input id="staff-start" type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </CheckField>
          <CheckField check={check} name="end" className="space-y-2">
            <Label htmlFor="staff-end">End</Label>
            <Input id="staff-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </CheckField>
        </div>
        <CheckSummary check={check} />
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={reset} disabled={isPending}>Reset</Button>
          <Button onClick={save} disabled={isPending}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
