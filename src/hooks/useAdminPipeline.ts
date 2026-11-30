import { useQuery } from "@tanstack/react-query";
import { format, subDays } from "date-fns";
import { orlandoToday } from "@/lib/orlandoDay";
import { supabase } from "@/integrations/supabase/client";
import { formatMoney } from "@/lib/paymentSummary";
import {
  pipelineAlerts,
  type PipelineAssignment,
  type PipelineBooking,
  type PipelineRow,
} from "@/lib/adminPipeline";

// Admin pipeline data (OEV Ops, phase 4). Admin-only page: RLS on bookings,
// booking_staff_assignments and driver_license_uploads lets admins read all.
// Three reads: the bookings still in play (or from the last 60 days), their
// staff assignments and which of them have a license on file.

const PIPELINE_COLUMNS =
  "id, reservation_number, full_name, company, email, event_date, start_time, end_time, event_type, " +
  "number_of_guests, lifecycle_status, status, payment_status, booking_origin, balance_amount, balance_paid_at, created_at";

const OPEN_LIFECYCLE = "pending,confirmed,pre_event_ready,in_progress,post_event";
const ID_CHUNK = 60; // keeps each ?booking_id=in.(...) URL short

async function inChunks<T>(ids: string[], read: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) out.push(...(await read(ids.slice(i, i + ID_CHUNK))));
  return out;
}

export async function fetchAdminPipeline(today: string): Promise<PipelineRow[]> {
  const since = format(subDays(new Date(`${today}T12:00:00`), 60), "yyyy-MM-dd");
  const { data, error } = await supabase
    .from("bookings")
    .select(PIPELINE_COLUMNS)
    .or(`lifecycle_status.in.(${OPEN_LIFECYCLE}),event_date.gte.${since}`)
    .order("event_date", { ascending: true });
  if (error) throw error;
  const bookings = (data ?? []) as unknown as PipelineBooking[];
  const ids = bookings.map((b) => b.id);
  if (ids.length === 0) return [];

  const [assignments, licensed] = await Promise.all([
    inChunks(ids, async (chunk) => {
      const { data: rows, error: e } = await supabase
        .from("booking_staff_assignments")
        .select("booking_id, status, response_status, assignment_type")
        .in("booking_id", chunk);
      if (e) throw e;
      return (rows ?? []) as PipelineAssignment[];
    }),
    inChunks(ids, async (chunk) => {
      // Not in the generated types yet (same cast as DriverLicenseTab).
      const { data: rows, error: e } = await supabase
        .from("driver_license_uploads" as never)
        .select("booking_id")
        .in("booking_id", chunk);
      if (e) throw e;
      return (rows ?? []) as Array<{ booking_id: string }>;
    }),
  ]);

  const withLicense = new Set(licensed.map((r) => r.booking_id));
  const byBooking = new Map<string, PipelineAssignment[]>();
  for (const a of assignments) byBooking.set(a.booking_id, [...(byBooking.get(a.booking_id) ?? []), a]);

  return bookings.map((booking) => ({
    booking,
    alerts: pipelineAlerts(
      booking,
      { hasLicense: withLicense.has(booking.id), assignments: byBooking.get(booking.id) ?? [] },
      today,
      formatMoney,
    ),
  }));
}

export function useAdminPipeline() {
  const today = orlandoToday();
  return useQuery({
    // Under "bookings" so every booking mutation that invalidates
    // ["bookings"] refreshes the pipeline too.
    queryKey: ["bookings", "admin-pipeline", today],
    queryFn: () => fetchAdminPipeline(today),
    refetchOnWindowFocus: true,
  });
}
