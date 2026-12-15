import { useEffect, useState } from "react";
import { format, addMonths, addDays, addWeeks, isSameDay, getDay, parseISO } from "date-fns";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarIcon, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { calculateEndDate, type BlockDuration } from "@/hooks/useAvailabilityBlocks";
import { useBookedDates, useAvailabilityBlocksForCalendar, useBlackoutDates, isDateFullyBooked, isTimeRangeAvailable } from "@/hooks/useBookedDates";
import { ADMIN_EVENT_TYPE_OPTIONS } from "@/lib/adminEventTypes";
import { recordExternalGhlSynced } from "@/hooks/useExternalSetupAlerts";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

interface ExternalBookingWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type BookingType = "hourly" | "daily";

const TIME_SLOTS = [
  "08:00", "09:00", "10:00", "11:00", "12:00", "13:00", "14:00", 
  "15:00", "16:00", "17:00", "18:00", "19:00", "20:00", "21:00", "22:00"
];

// Helper function to generate recurring dates for hourly bookings
const generateRecurringDates = (startDate: Date, duration: BlockDuration): Date[] => {
  const dates: Date[] = [startDate];
  
  if (duration === "1_day") {
    return dates;
  }
  
  const dayOfWeek = getDay(startDate);
  const endDate = calculateEndDate(startDate, duration);
  let currentDate = addWeeks(startDate, 1);
  
  // Generate all dates with the same day of week until endDate
  while (currentDate <= endDate) {
    if (getDay(currentDate) === dayOfWeek) {
      dates.push(new Date(currentDate));
    }
    currentDate = addDays(currentDate, 1);
  }
  
  return dates;
};

export function ExternalBookingWizard({ open, onOpenChange }: ExternalBookingWizardProps) {
  const queryClient = useQueryClient();
  const { data: bookedSlots = [] } = useBookedDates();
  const { data: availabilityBlocks = [] } = useAvailabilityBlocksForCalendar();
  const { data: blackoutDates = [] } = useBlackoutDates();
  const [isSubmitting, setIsSubmitting] = useState(false);
  
  // Form state
  const [bookingType, setBookingType] = useState<BookingType>("daily");
  const [date, setDate] = useState<Date | undefined>(undefined);
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [duration, setDuration] = useState<BlockDuration>("1_day");
  const [numberOfGuests, setNumberOfGuests] = useState(50);
  const [totalAmount, setTotalAmount] = useState("");
  const [eventType, setEventType] = useState("");
  const [clientName, setClientName] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [notes, setNotes] = useState("");

  // check feature
  const check = useCheckFeature([
    { name: "date", ok: !!date, label: "event date", message: "Please choose an event date." },
    { name: "startTime", ok: bookingType !== "hourly" || !!startTime, label: "start time", message: "Please choose a start time." },
    { name: "endTime", ok: bookingType !== "hourly" || !!endTime, label: "end time", message: "Please choose an end time." },
    { name: "eventType", ok: !!eventType, label: "event type", message: "Please choose an event type." },
    {
      name: "totalAmount",
      ok: totalAmount.trim() !== "" && !isNaN(parseFloat(totalAmount)) && parseFloat(totalAmount) >= 0,
      label: "total amount paid",
      message: "Please enter the total amount the client paid.",
    },
    { name: "clientName", ok: !!clientName.trim(), label: "client name", message: "Please enter the client name." },
    { name: "clientEmail", ok: !!clientEmail.trim(), label: "client email", message: "Please enter the client email." },
    { name: "clientPhone", ok: !!clientPhone.trim(), label: "client phone", message: "Please enter the client phone." },
  ]);

  useEffect(() => {
    if (open) check.reset();
  }, [open, check.reset]);

  const resetForm = () => {
    setBookingType("daily");
    setDate(undefined);
    setStartTime("");
    setEndTime("");
    setDuration("1_day");
    setNumberOfGuests(50);
    setTotalAmount("");
    setEventType("");
    setClientName("");
    setClientEmail("");
    setClientPhone("");
    setNotes("");
  };

  const handleClose = () => {
    resetForm();
    onOpenChange(false);
  };

  // Calculate end date based on duration
  const getEndDate = (): Date | undefined => {
    if (!date) return undefined;
    return calculateEndDate(date, duration);
  };

  const handleSubmit = async () => {
    if (isSubmitting) return;
    if (!check.run()) return;
    if (!date) {
      return;
    }
    if (!eventType) {
      return;
    }
    if (!clientName.trim()) {
      return;
    }
    if (!clientEmail.trim()) {
      return;
    }
    if (!clientPhone.trim()) {
      return;
    }
    if (bookingType === "hourly" && (!startTime || !endTime)) {
      return;
    }
    const parsedTotal = parseFloat(totalAmount);
    if (totalAmount.trim() === "" || isNaN(parsedTotal) || parsedTotal < 0) {
      return;
    }

    // Validate availability
    if (bookingType === "daily") {
      const isAvailable = !isDateFullyBooked(date, bookedSlots, availabilityBlocks, blackoutDates);
      if (!isAvailable) {
        toast.error("This date is not available for daily booking. There may be existing hourly or daily bookings.");
        return;
      }
    }

    if (bookingType === "hourly") {
      // For hourly bookings, check all recurring dates
      const recurringDates = generateRecurringDates(date, duration);
      
      for (const recurringDate of recurringDates) {
        const isAvailable = isTimeRangeAvailable(recurringDate, startTime, endTime, bookedSlots, availabilityBlocks, blackoutDates);
        if (!isAvailable) {
          toast.error(`This time slot is not available on ${format(recurringDate, "MM/dd/yyyy")}. Please choose different times or dates.`);
          return;
        }
      }
    }

    // External bookings are one date each (one payment); the server refuses
    // series, so never report a recurrence that was not created (Codex E-16).
    if (bookingType === "hourly" && duration !== "1_day") {
      toast.error("External bookings are one date each. Create each date separately.");
      return;
    }

    setIsSubmitting(true);

    try {
      const eventDate = format(date, "yyyy-MM-dd");
      const endDate = getEndDate();
      const endDateStr = endDate ? format(endDate, "yyyy-MM-dd") : eventDate;

      // For hourly bookings, force duration to 1 day
      const effectiveDuration = bookingType === "hourly" ? "1_day" : duration;
      const effectiveEndDate = bookingType === "hourly" ? eventDate : endDateStr;

      // E-16 (86e40ach2): one server call locks the date, re-checks conflicts,
      // creates the booking (fully paid, website automation policy) and its
      // block, in confirmed with the checklist done. It reaches pre_event_ready
      // when its assigned staff accept (1dfqjx6vh17).
      const { data: created, error: createError } = await supabase.rpc("admin_create_blocking_booking" as never, {
        p: {
          kind: "external",
          booking_type: bookingType,
          dates: [eventDate],
          end_date: bookingType === "daily" ? effectiveEndDate : null,
          start_time: bookingType === "hourly" ? startTime : null,
          end_time: bookingType === "hourly" ? endTime : null,
          number_of_guests: numberOfGuests,
          event_type: eventType,
          client_name: clientName,
          client_email: clientEmail,
          client_phone: clientPhone,
          notes: notes || null,
          total_amount: parsedTotal,
        },
      } as never);
      if (createError) throw createError;
      const result = (created ?? {}) as { booking_ids?: string[]; warnings?: string[] };
      const booking = { id: result.booking_ids?.[0] as string };
      if (!booking.id) throw new Error("The booking was not created");
      if (result.warnings?.length) {
        toast.error("Booking created with warnings", { description: result.warnings.join("; ") });
      }
      // 1dfqjx6vh17: external bookings follow the same rule as every booking.
      toast.info("Assign staff on the booking", {
        description: "It moves to Pre-Event Ready when every assigned staff member accepts.",
      });

      // Automation: host report jobs, one_hour_report, guest feedback (balance
      // jobs are skipped because the booking is fully paid). Dedupes on jobs.
      try {
        const { error: automationError } = await supabase.functions.invoke(
          "trigger-booking-automation",
          { body: { booking_id: booking.id } },
        );
        if (automationError) {
          console.error("trigger-booking-automation failed:", automationError);
          toast.error("Booking created, but automation scheduling may have failed");
        }
      } catch (automationErr) {
        console.error("Error triggering automation:", automationErr);
        toast.error("Booking created, but automation setup failed");
      }

      // Step 4: Sync to GHL (snapshot webhook + calendar)
      // sync-to-ghl sends the booking snapshot (reservation_number, customer
      // info, flags) so GHL contact custom fields populate for automated
      // messages, then triggers the calendar sync itself.
      try {
        console.log("Syncing external booking to GHL:", booking.id);
        const { data: ghlData, error: ghlError } = await supabase.functions.invoke("sync-to-ghl", {
          body: { booking_id: booking.id },
        });
        if (ghlError || (ghlData as { ok?: boolean } | null)?.ok === false) {
          console.error("sync-to-ghl failed:", ghlError ?? ghlData);
          toast.error("Booking created, but GHL did not update. The Dashboard will offer a retry.");
        } else {
          await recordExternalGhlSynced(booking.id);
        }
      } catch (syncError) {
        console.error("Error syncing to GHL:", syncError);
        // Don't fail the booking creation if sync fails
      }

      // Step 5: E01 confirmation email to the client. External clients get no
      // payment emails (paid via the external platform), so this is their only
      // creation-time communication; without it a booking made >30 days out
      // stays silent until the 30-day GHL check-in. Function is idempotent
      // (one send per booking, guarded by the external_confirmation_sent event).
      try {
        const { error: e01Error } = await supabase.functions.invoke(
          "send-external-booking-confirmation",
          { body: { booking_id: booking.id } },
        );
        if (e01Error) {
          console.error("send-external-booking-confirmation failed:", e01Error);
          toast.error("Booking created, but the confirmation email may not have been sent");
        }
      } catch (e01Err) {
        console.error("Error sending E01 confirmation:", e01Err);
        toast.error("Booking created, but the confirmation email may not have been sent");
      }

      // Step 6: Populate revenue items
      try {
        console.log("Populating revenue items for booking:", booking.id);
        const { error: revenueError } = await supabase.rpc('populate_booking_revenue_items', {
          p_booking_id: booking.id,
          p_is_historical: false
        });
        
        if (revenueError) {
          console.error('Failed to create revenue items:', revenueError);
        } else {
          console.log('Revenue items populated successfully');
        }
      } catch (revErr) {
        console.error('Exception populating revenue items:', revErr);
        // Don't fail the booking creation if revenue items fail
      }

      // Invalidate queries
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
      queryClient.invalidateQueries({ queryKey: ["availability-blocks"] });
      queryClient.invalidateQueries({ queryKey: ["booked-dates"] });

      // Success message
      let successMessage = "";
      if (bookingType === "hourly" && duration !== "1_day") {
        const recurringDates = generateRecurringDates(date, duration);
        successMessage = `External recurring booking created for ${recurringDates.length} occurrence(s) every ${format(date, "EEEE")} from ${format(date, "MM/dd")} to ${format(getEndDate()!, "MM/dd/yyyy")}`;
      } else if (bookingType === "daily" && effectiveDuration !== "1_day") {
        successMessage = `External booking created for ${format(date, "MM/dd")} - ${format(parseISO(effectiveEndDate), "MM/dd/yyyy")}`;
      } else {
        successMessage = `External booking created for ${format(date, "MM/dd/yyyy")}`;
      }
      
      toast.success(successMessage);
      handleClose();
    } catch (error) {
      console.error("Error creating external booking:", error);
      toast.error("Failed to create external booking", { description: (error as { message?: string })?.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-lg max-h-[90vh] supports-[height:100dvh]:max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create External Booking</DialogTitle>
          <DialogDescription>
            Block time for external partner events. Staff can be assigned later from the booking details.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6 py-4">
          {/* Booking Type */}
          <div className="space-y-2">
            <Label>Booking Type</Label>
            <RadioGroup
              value={bookingType}
              onValueChange={(v) => setBookingType(v as BookingType)}
              className="flex gap-4"
            >
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="daily" id="daily" />
                <Label htmlFor="daily" className="font-normal cursor-pointer">Full Day</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="hourly" id="hourly" />
                <Label htmlFor="hourly" className="font-normal cursor-pointer">Hourly</Label>
              </div>
            </RadioGroup>
          </div>

          {/* Date Selection */}
          <CheckField check={check} name="date" className="space-y-2">
            <Label>Event Date</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "w-full justify-start text-left font-normal",
                    !date && "text-muted-foreground"
                  )}
                >
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {date ? format(date, "MM/dd/yyyy") : "Select date"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={date}
                  onSelect={setDate}
                  disabled={(date) => date < new Date()}
                  initialFocus
                />
              </PopoverContent>
            </Popover>
          </CheckField>

          {/* Duration */}
          <div className="space-y-2">
            <Label>Duration</Label>
            <Select value={duration} onValueChange={(v) => setDuration(v as BlockDuration)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1_day">
                  {bookingType === "hourly" ? "Single Occurrence" : "1 Day"}
                </SelectItem>
                <SelectItem value="1_week">1 Week</SelectItem>
                <SelectItem value="1_month">1 Month</SelectItem>
                <SelectItem value="2_months">2 Months</SelectItem>
              </SelectContent>
            </Select>
            {date && duration !== "1_day" && (
              <p className="text-sm text-muted-foreground">
                {bookingType === "hourly" 
                  ? `Repeats every ${format(date, "EEEE")} from ${format(date, "MM/dd")} to ${format(getEndDate()!, "MM/dd/yyyy")}`
                  : `Blocks from ${format(date, "MM/dd")} to ${format(getEndDate()!, "MM/dd/yyyy")}`
                }
              </p>
            )}
          </div>

          {/* Time Selection (only for hourly) */}
          {bookingType === "hourly" && (
            <div className="grid grid-cols-2 gap-4">
              <CheckField check={check} name="startTime" className="space-y-2">
                <Label>Start Time</Label>
                <Input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  step={60}
                />
                <p className="text-xs text-muted-foreground">Type or pick any time (24h format)</p>
              </CheckField>
              <CheckField check={check} name="endTime" className="space-y-2">
                <Label>End Time</Label>
                <Input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  step={60}
                />
                <p className="text-xs text-muted-foreground">Must be after start time</p>
              </CheckField>
            </div>
          )}

          {/* Event Type */}
          <CheckField check={check} name="eventType" className="space-y-2">
            <Label>Event Type</Label>
            <Select value={eventType} onValueChange={setEventType}>
              <SelectTrigger>
                <SelectValue placeholder="Select event type" />
              </SelectTrigger>
              <SelectContent>
                {ADMIN_EVENT_TYPE_OPTIONS.map((type) => (
                  <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </CheckField>

          {/* Number of Guests */}
          <div className="space-y-2">
            <Label>Number of Guests</Label>
            <Input
              type="number"
              min={1}
              value={numberOfGuests}
              onChange={(e) => setNumberOfGuests(parseInt(e.target.value) || 1)}
            />
          </div>

          {/* Total Amount Paid */}
          <CheckField check={check} name="totalAmount" className="space-y-2">
            <Label>Total Amount Paid *</Label>
            <Input
              type="number"
              min={0}
              step="0.01"
              value={totalAmount}
              onChange={(e) => setTotalAmount(e.target.value)}
              placeholder="0.00"
            />
            <p className="text-xs text-muted-foreground">
              Full event price the client already paid (deposit + balance). Recorded as fully paid.
            </p>
          </CheckField>

          {/* Client Info */}
          <div className="space-y-4">
            <CheckField check={check} name="clientName" className="space-y-2">
              <Label>Client Name *</Label>
              <Input
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Enter client name"
              />
              <p className="text-xs text-muted-foreground">Will be saved as: {clientName || "[Name]"} - External</p>
            </CheckField>
            <div className="grid grid-cols-2 gap-4">
              <CheckField check={check} name="clientEmail" className="space-y-2">
                <Label>Email *</Label>
                <Input
                  type="email"
                  value={clientEmail}
                  onChange={(e) => setClientEmail(e.target.value)}
                  placeholder="client@example.com"
                />
              </CheckField>
              <CheckField check={check} name="clientPhone" className="space-y-2">
                <Label>Phone *</Label>
                <Input
                  value={clientPhone}
                  onChange={(e) => setClientPhone(e.target.value)}
                  placeholder="(555) 123-4567"
                />
              </CheckField>
            </div>
          </div>

          {/* Notes */}
          <div className="space-y-2">
            <Label>Notes</Label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Notes about this external booking..."
              rows={3}
            />
          </div>
        </div>

        {/* Actions */}
        <CheckSummary check={check} />
        <div className="flex justify-end gap-3 pt-4 border-t">
          <Button variant="outline" onClick={handleClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={isSubmitting}>
            {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Create External Booking
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
