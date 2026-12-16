import { useMutation } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { publicRpc } from "@/lib/publicRpc";
import type { BookedSlot } from "@/hooks/useBookedDates";
import type { Json } from "@/integrations/supabase/types";
import { BookingFormData } from "@/pages/Book";
import { format, parseISO, isWithinInterval } from "date-fns";
import { DAILY_END_TIME, DAILY_START_TIME } from "@/lib/dailyWindow";
import { isAcknowledged, surveyForBooking } from "@/lib/productionSurvey";
import { bartenderHoursProblem } from "@/lib/bookingPricing";

interface CreateBookingResult {
  bookingId: string;
  reservationNumber: string;
}

// Generate a unique reservation number
export const generateReservationNumber = (): string => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // Exclude confusing chars like 0, O, 1, I
  let result = "OEV-";
  for (let i = 0; i < 6; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
};

// Helper: Convert time string to minutes
const toMinutes = (time: string): number => {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

// Check if two time ranges overlap
const doTimeRangesOverlap = (
  start1: string,
  end1: string,
  start2: string,
  end2: string
): boolean => {
  const start1Min = toMinutes(start1);
  const end1Min = toMinutes(end1);
  const start2Min = toMinutes(start2);
  const end2Min = toMinutes(end2);
  return start1Min < end2Min && end1Min > start2Min;
};

// Check if date is within a range
const isDateInRange = (date: Date, startDate: string, endDate: string): boolean => {
  const start = parseISO(startDate);
  const end = parseISO(endDate);
  return isWithinInterval(date, { start, end });
};

export const useCreateBooking = () => {
  return useMutation({
    mutationFn: async (formData: Partial<BookingFormData>): Promise<CreateBookingResult> => {
      // Validate required fields
      if (!formData.date) throw new Error("Event date is required");
      if (!formData.fullName) throw new Error("Full name is required");
      if (!formData.email) throw new Error("Email is required");
      if (!formData.phone) throw new Error("Phone is required");
      if (!formData.eventType) throw new Error("Event type is required");
      if (!formData.pricing) throw new Error("Pricing data is required");
      if (!formData.signature) throw new Error("Signature is required");
      if (!formData.initials) throw new Error("Initials are required");
      if (!formData.signerName) throw new Error("Signer name is required");
      if (formData.package === "workshop" && !isAcknowledged(formData.productionSurvey)) {
        throw new Error("Please confirm the production price note in the Add-Ons step");
      }

      // Same rule create-checkout enforces (2026-12 bar policy, 1dfqjx6yzpd).
      const bartenderProblem = bartenderHoursProblem({
        alcoholServed: formData.alcoholServed,
        bartenderStartTime: formData.bartenderStartTime,
        bartenderEndTime: formData.bartenderEndTime,
        startTime: formData.bookingType === "hourly" ? formData.startTime : DAILY_START_TIME,
        endTime: formData.bookingType === "hourly" ? formData.endTime : DAILY_END_TIME,
      });
      if (bartenderProblem) throw new Error(bartenderProblem.message);

      const eventDateStr = format(formData.date, "yyyy-MM-dd");
      const bookingType = formData.bookingType as "hourly" | "daily";

      // Validate availability
      // 1. Check existing paid bookings
      const { data: existingBookings, error: bookingsError } = await publicRpc<BookedSlot[]>(
        "get_public_booked_slots",
        { p_from: eventDateStr, p_to: eventDateStr },
      );

      if (bookingsError) {
        console.error("Error checking bookings:", bookingsError);
        throw new Error("Failed to check availability");
      }

      // 2. Check availability blocks
      const { data: availabilityBlocks, error: blocksError } = await supabase
        .from("availability_blocks")
        .select("block_type, start_date, end_date, start_time, end_time")
        .lte("start_date", eventDateStr)
        .gte("end_date", eventDateStr);

      if (blocksError) {
        console.error("Error checking availability blocks:", blocksError);
        throw new Error("Failed to check availability");
      }

      // 3. Check blackout dates
      const { data: blackoutDates, error: blackoutError } = await supabase
        .from("blackout_dates")
        .select("start_date, end_date")
        .lte("start_date", eventDateStr)
        .gte("end_date", eventDateStr);

      if (blackoutError) {
        console.error("Error checking blackout dates:", blackoutError);
        throw new Error("Failed to check availability");
      }

      // Check if date is in blackout period
      if (blackoutDates && blackoutDates.length > 0) {
        throw new Error("This date is not available. Please select a different date.");
      }

      // Validate based on booking type
      if (bookingType === "daily") {
        // Daily booking: Cannot book if ANY booking or block exists on this date
        if (existingBookings && existingBookings.length > 0) {
          throw new Error("This date is not available for full-day booking. There are existing bookings on this date.");
        }

        if (availabilityBlocks && availabilityBlocks.length > 0) {
          const hasBlockingBlock = availabilityBlocks.some((block) => 
            isDateInRange(formData.date!, block.start_date, block.end_date)
          );
          if (hasBlockingBlock) {
            throw new Error("This date is not available for full-day booking. There are existing bookings on this date.");
          }
        }
      } else if (bookingType === "hourly") {
        // Hourly booking: Check for conflicts
        if (!formData.startTime || !formData.endTime) {
          throw new Error("Start and end times are required for hourly bookings");
        }

        // Check if there's a daily booking
        const hasDailyBooking = existingBookings?.some((b) => b.booking_type === "daily");
        if (hasDailyBooking) {
          throw new Error("This date is not available for hourly booking. There is a full-day booking on this date.");
        }

        // Check if there's a daily block
        const hasDailyBlock = availabilityBlocks?.some(
          (block) => 
            block.block_type === "daily" && 
            isDateInRange(formData.date!, block.start_date, block.end_date)
        );
        if (hasDailyBlock) {
          throw new Error("This date is not available for hourly booking. There is a full-day booking on this date.");
        }

        // Check for hourly time conflicts
        const hasHourlyConflict = existingBookings?.some((b) => {
          if (b.booking_type === "hourly" && b.start_time && b.end_time) {
            return doTimeRangesOverlap(formData.startTime!, formData.endTime!, b.start_time, b.end_time);
          }
          return false;
        });

        if (hasHourlyConflict) {
          throw new Error("This time slot is not available. There are conflicting hourly bookings.");
        }

        // Check for hourly block conflicts
        const hasBlockConflict = availabilityBlocks?.some((block) => {
          if (block.block_type === "hourly" && block.start_time && block.end_time &&
              isDateInRange(formData.date!, block.start_date, block.end_date)) {
            return doTimeRangesOverlap(formData.startTime!, formData.endTime!, block.start_time, block.end_time);
          }
          return false;
        });

        if (hasBlockConflict) {
          throw new Error("This time slot is not available. There are conflicting hourly bookings.");
        }
      }

      // Map form data to database columns
      // Daily bookings cover the whole event day, 12:01 AM - 11:59 PM (Luis 2026-12-03)
      const bookingFields = {
        booking_type: bookingType,
        event_date: eventDateStr,
        start_time: formData.bookingType === "hourly" ? formData.startTime : DAILY_START_TIME,
        end_time: formData.bookingType === "hourly" ? formData.endTime : DAILY_END_TIME,
        number_of_guests: formData.numberOfGuests || 1,
        event_type: formData.eventType,
        event_type_other: formData.eventType === "other" ? formData.eventTypeOther : null,
        client_notes: formData.notes || null,
        package: (formData.package || "none") as "none" | "basic" | "led" | "workshop",
        package_start_time: formData.package !== "none" ? formData.packageStartTime || null : null,
        package_end_time: formData.package !== "none" ? formData.packageEndTime || null : null,
        setup_breakdown: formData.setupBreakdown || false,
        tablecloths: formData.tablecloths || false,
        tablecloth_quantity: formData.tablecloths ? formData.tableclothQuantity || 0 : 0,
        tablecloth_color: formData.tablecloths && formData.tableclothColor ? formData.tableclothColor : null,
        base_rental: formData.pricing.baseRental,
        cleaning_fee: formData.pricing.cleaningFee,
        package_cost: formData.pricing.packageCost,
        optional_services: formData.pricing.optionalServices,
        discount_amount: formData.pricing.discount || 0,
        discount_code: formData.pricing.discountCode || null,
        taxes_fees: 0,
        total_amount: formData.pricing.total,
        deposit_amount: formData.pricing.deposit,
        balance_amount: formData.pricing.balance,
        full_name: formData.fullName,
        email: formData.email,
        phone: formData.phone,
        company: formData.company || null,
        agree_to_rules: formData.agreeToRules || false,
        // Per-guest bar packages are retired (2026-12); the legacy columns stay
        // for old bookings. beer_wine_service mirrors alcohol_served so older
        // screens that read it still flag the event.
        beer_wine_service: !!formData.alcoholServed,
        bar_package: "none",
        bar_guest_count: null,
        alcohol_served: !!formData.alcoholServed,
        bartender_start_time: formData.alcoholServed ? formData.bartenderStartTime || null : null,
        bartender_end_time: formData.alcoholServed ? formData.bartenderEndTime || null : null,
        bartender_cost: formData.alcoholServed ? formData.pricing.bartenderCost ?? 0 : 0,
        bar_setup: !!formData.barSetup,
        bar_setup_cost: formData.barSetup ? formData.pricing.barSetupCost ?? 0 : 0,
        initials: formData.initials,
        signer_name: formData.signerName,
        signature: formData.signature,
        signature_date: format(new Date(), "yyyy-MM-dd"),
        license_front_path: formData.licenseFrontPath || null,
        license_back_path: formData.licenseBackPath || null,
        // Live Workshop production survey (1dfqjx6y5d8). NULL for every other
        // package, which also clears it if a pending booking switched away.
        production_survey: surveyForBooking(formData.package, formData.productionSurvey) as unknown as Json | null,
      };

      // The server creates the pending booking, or refreshes the one this guest
      // already started for the same email and date. It sets the status, policy
      // and reservation number itself: the browser has no access to the table
      // (S-10, ClickUp 1dfqjx6wk8w).
      const { data, error } = await publicRpc<{ id: string; reservation_number: string | null }>(
        "create_public_booking",
        { p_booking: bookingFields },
      );

      if (error) {
        console.error("Error creating booking:", error);
        throw new Error(error.message);
      }

      if (!data?.id) {
        throw new Error("No data returned from booking creation");
      }

      return { bookingId: data.id, reservationNumber: data.reservation_number ?? "" };
    },
  });
};
