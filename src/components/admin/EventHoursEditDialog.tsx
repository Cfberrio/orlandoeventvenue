import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useUpdateBookingTimes } from "@/hooks/useAdminData";
import { isValidTimeRange, toTimeInputValue } from "@/lib/assignmentHours";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

interface Props {
  bookingId: string;
  startTime: string | null;
  endTime: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function EventHoursEditDialog({ bookingId, startTime, endTime, open, onOpenChange }: Props) {
  const { toast } = useToast();
  const { mutateAsync, isPending } = useUpdateBookingTimes();
  const [start, setStart] = useState(toTimeInputValue(startTime));
  const [end, setEnd] = useState(toTimeInputValue(endTime));

  // check feature
  const check = useCheckFeature([
    { name: "start", ok: !!start, label: "start time", message: "Please choose a start time." },
    { name: "end", ok: !!end && isValidTimeRange(start, end), label: "end time", message: "Please choose an end time after the start time." },
  ]);

  useEffect(() => {
    if (open) {
      check.reset();
      setStart(toTimeInputValue(startTime));
      setEnd(toTimeInputValue(endTime));
    }
  }, [open, startTime, endTime, check.reset]);

  const save = async () => {
    if (isPending) return;
    if (!check.run()) return;
    if (!isValidTimeRange(start, end)) {
      return;
    }
    try {
      await mutateAsync({ bookingId, startTime: start, endTime: end });
      toast({ title: "Event schedule updated" });
      onOpenChange(false);
    } catch (e) {
      toast({ title: "Could not update", description: "Try again.", variant: "destructive" });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit event schedule</DialogTitle>
          <DialogDescription>Change the event start and end time. This affects every staff member’s derived hours.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <CheckField check={check} name="start" className="space-y-2">
            <Label htmlFor="event-start">Start</Label>
            <Input id="event-start" type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </CheckField>
          <CheckField check={check} name="end" className="space-y-2">
            <Label htmlFor="event-end">End</Label>
            <Input id="event-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </CheckField>
        </div>
        <CheckSummary check={check} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} disabled={isPending}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
