import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useStaffSession } from "./useStaffSession";
import {
  flattenStaffBookingDetail,
  toStaffAssignedBooking,
  type StaffAssignedBooking,
  type StaffBookingDetail as StaffBookingDetailRpc,
  type StaffBookingListItem,
  type StaffBookingView,
} from "@/lib/staffBooking";

// Phase 3b (OEV Ops): the list/schedule row now comes from the money-free
// get_staff_bookings RPC; see src/lib/staffBooking.ts.
export type StaffBooking = StaffAssignedBooking;

export interface CleaningReport {
  id: string;
  booking_id: string;
  status: string;
  cleaner_name: string | null;
  cleaner_role: string | null;
  clean_issues_notes: string | null;
  inventory_update_needed: boolean;
  inventory_items: any[];
  media_front_door: any[];
  media_main_area: any[];
  media_rack: any[];
  media_bathrooms: any[];
  media_kitchen: any[];
  media_deep_cleaning: any[];
  clean_check_floors: boolean;
  clean_check_bathrooms: boolean;
  clean_check_kitchen: boolean;
  clean_check_trash_removed: boolean;
  clean_check_equipment_stored: boolean;
  clean_check_tables_chairs_positioned: boolean;
  clean_check_lights_off: boolean;
  clean_check_office_door_closed: boolean;
  clean_check_door_locked: boolean;
  clean_check_deep_cleaning_done: boolean;
  completed_at: string | null;
  created_at: string;
}

// Staff reads go through the money-free RPCs (OEV Ops phase 3b). They resolve
// the caller from auth.uid(), so no staff id is sent and nobody can read
// someone else's work. Generated types don't know these RPCs yet.
// Wrapped, not `supabase.rpc` itself: an unbound rpc loses `this` and throws.
type UntypedRpc = (
  fn: string,
  args?: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>;
const staffRpc: UntypedRpc = (fn, args) => (supabase.rpc as unknown as UntypedRpc)(fn, args);

async function fetchStaffBookings(from?: string, to?: string): Promise<StaffBooking[]> {
  const { data, error } = await staffRpc("get_staff_bookings", { p_from: from ?? null, p_to: to ?? null });
  if (error) throw error;
  return ((Array.isArray(data) ? data : []) as StaffBookingListItem[]).map(toStaffAssignedBooking);
}

// Bookings assigned to the signed-in staff member (not cancelled, not declined).
export function useStaffAssignedBookings() {
  const { staffMember } = useStaffSession();

  return useQuery({
    queryKey: ["staff-assigned-bookings", staffMember?.id],
    queryFn: () => fetchStaffBookings(),
    enabled: !!staffMember?.id,
  });
}

// One booking for the signed-in staff member, with their assignment, the team
// and paid add-ons. null when they are not assigned (or it was cancelled).
export function useStaffBookingDetail(bookingId: string) {
  const { staffMember } = useStaffSession();

  return useQuery({
    queryKey: ["staff-booking-detail", bookingId, staffMember?.id],
    queryFn: async (): Promise<StaffBookingView | null> => {
      const { data, error } = await staffRpc("get_staff_booking_detail", { p_booking_id: bookingId });
      if (error) throw error;
      return data ? flattenStaffBookingDetail(data as StaffBookingDetailRpc) : null;
    },
    enabled: !!bookingId && !!staffMember?.id,
  });
}

// Get cleaning report for a booking
export function useBookingCleaningReport(bookingId: string) {
  return useQuery({
    queryKey: ["booking-cleaning-report", bookingId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("booking_cleaning_reports")
        .select("*")
        .eq("booking_id", bookingId)
        .maybeSingle();
      
      if (error) throw error;
      return data as CleaningReport | null;
    },
    enabled: !!bookingId,
  });
}

// Update or create cleaning report
export function useUpdateCleaningReport() {
  const queryClient = useQueryClient();
  const { staffMember } = useStaffSession();

  return useMutation({
    mutationFn: async ({
      bookingId,
      reportData,
    }: {
      bookingId: string;
      reportData: Partial<CleaningReport>;
    }) => {
      if (!staffMember?.id) throw new Error("Your staff session expired; sign in again");
      // E-10/E-11 (86e40ach2): one server call saves the report, opens the
      // maintenance ticket and updates inventory, or fails with the reason.
      const { data, error } = await supabase.rpc("staff_submit_cleaning_report" as any, {
        p_staff_id: staffMember.id,
        p_booking_id: bookingId,
        p_report: reportData,
      });
      if (error) throw error;
      return data as { report_id: string; ticket_id: string | null; inventory_lines: number };
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["booking-cleaning-report", variables.bookingId] });
      queryClient.invalidateQueries({ queryKey: ["staff-booking-detail"] });
    },
  });
}

// Upload file to storage
export async function uploadCleaningMedia(
  file: File,
  bookingId: string,
  fieldId: string
): Promise<string> {
  const fileExt = file.name.split('.').pop();
  const fileName = `${bookingId}/${fieldId}/${Date.now()}.${fileExt}`;
  
  const { error: uploadError } = await supabase.storage
    .from("cleaning-media")
    .upload(fileName, file);
  
  if (uploadError) throw uploadError;
  
  const { data } = supabase.storage
    .from("cleaning-media")
    .getPublicUrl(fileName);
  
  return data.publicUrl;
}

// Create maintenance ticket
export function useCreateMaintenanceTicket() {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async (ticket: {
      booking_id: string;
      title: string;
      description: string;
      reported_by_role: string;
      priority: string;
    }) => {
      const { data, error } = await supabase
        .from("maintenance_tickets")
        .insert(ticket)
        .select()
        .single();
      
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["maintenance-tickets"] });
    },
  });
}

// Remove staff assignment (self-unassign)
export function useRemoveStaffAssignment() {
  const queryClient = useQueryClient();
  const { staffMember } = useStaffSession();
  
  return useMutation({
    mutationFn: async ({ assignmentId }: { bookingId: string; assignmentId: string }) => {
      if (!staffMember?.id) throw new Error("Not signed in");
      // M-33 (86e40ach2): the old browser-side delete was silently blocked by
      // table permissions (anon has no DELETE), so staff thought they were off
      // the event and the office never knew. The RPC removes the assignment,
      // refuses once the work is completed or paid, and records the event.
      const { error } = await supabase.rpc("staff_unassign_self" as any, {
        p_assignment_id: assignmentId,
        p_staff_id: staffMember.id,
      });
      if (error) throw error;
      return { success: true };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["staff-assigned-bookings"] });
      queryClient.invalidateQueries({ queryKey: ["staff-booking-detail"] });
    },
  });
}

// Schedule: the signed-in staff member's bookings in a date range.
export function useStaffScheduleData(dateFrom: string, dateTo: string) {
  const { staffMember } = useStaffSession();

  return useQuery({
    queryKey: ["staff-schedule-data", staffMember?.id, dateFrom, dateTo],
    queryFn: async () => ({ bookings: await fetchStaffBookings(dateFrom, dateTo) }),
    enabled: !!staffMember?.id && !!dateFrom && !!dateTo,
  });
}

// Bar Vendor: Mark customer as contacted from staff portal.
// One RPC updates the assignment, the booking's bar fields and the audit
// event. Contacting the guest no longer completes the assignment: completion
// (and payroll) follows the event like every other role (ClickUp 86e40ach2,
// S-2 / M-34).
export function useMarkBarCustomerContacted() {
  const queryClient = useQueryClient();
  const { staffMember } = useStaffSession();

  return useMutation({
    mutationFn: async ({ bookingId: _bookingId, assignmentId }: { bookingId: string; assignmentId: string }) => {
      if (!staffMember?.id) throw new Error("Staff session expired. Please log in again.");

      const { error } = await (supabase.rpc as any)("staff_mark_bar_contacted", {
        p_assignment_id: assignmentId,
        p_staff_id: staffMember.id,
      });
      if (error) throw error;

      return { success: true };
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["staff-booking-detail", vars.bookingId] });
      queryClient.invalidateQueries({ queryKey: ["staff-assigned-bookings"] });
      queryClient.invalidateQueries({ queryKey: ["booking", vars.bookingId] });
    },
  });
}

// Cleaning staff tick a prep item before doors open (tablecloths set out,
// setup done). The RPC checks the caller (auth.uid()) has a cleaning
// assignment on this booking; ClickUp 1dfqjx6x0p9.
export function useSetPrepCheck() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ bookingId, item, done }: { bookingId: string; item: "tablecloths" | "setup_breakdown"; done: boolean }) => {
      const { data, error } = await staffRpc("staff_set_prep_check", {
        p_booking_id: bookingId,
        p_item: item,
        p_done: done,
      });
      if (error) throw error;
      return data as { item: string; done: boolean; done_at: string | null };
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["staff-booking-detail", vars.bookingId] });
      // The /staff list shows the same "Set out" badge from get_staff_bookings.prep.
      queryClient.invalidateQueries({ queryKey: ["staff-assigned-bookings"] });
    },
  });
}

// Staff accepts or rejects a booking assignment from the staff portal.
// ST2-16: the RPC records the answer and the database queues the office email
// (send-staff-notices). The browser no longer calls a public mail function.
export function useRespondToAssignment() {
  const queryClient = useQueryClient();
  const { staffMember } = useStaffSession();

  return useMutation({
    mutationFn: async ({
      assignmentId,
      response,
    }: {
      bookingId: string;
      assignmentId: string;
      response: "accepted" | "rejected";
    }) => {
      if (!staffMember?.id) throw new Error("Staff session expired. Please log in again.");

      const { data, error } = await (supabase.rpc as any)("staff_respond_to_assignment", {
        p_assignment_id: assignmentId,
        p_staff_id: staffMember.id,
        p_response: response,
      });
      if (error) throw error;

      return { success: true, changed: (data as { changed?: boolean } | null)?.changed !== false };
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["staff-assigned-bookings"] });
      queryClient.invalidateQueries({ queryKey: ["staff-booking-detail", vars.bookingId] });
      queryClient.invalidateQueries({ queryKey: ["booking-staff-assignments", vars.bookingId] });
      // The DB recomputes Pre-Event Ready on every response (ClickUp 86e3zjfq6).
      queryClient.invalidateQueries({ queryKey: ["booking-readiness", vars.bookingId] });
      queryClient.invalidateQueries({ queryKey: ["booking", vars.bookingId] });
      queryClient.invalidateQueries({ queryKey: ["bookings"] });
    },
  });
}


/** E-1 (86e40ach2): services the office added after booking and the guest
 * already paid (add-on invoices). Read through an RPC because the staff portal
 * cannot read booking_addon_invoices directly. The booking row is never
 * changed for these, so they are shown apart from the original add-ons. */
export interface StaffPaidAddon {
  id: string;
  paid_at: string | null;
  package: string | null;
  package_start_time: string | null;
  package_end_time: string | null;
  setup_breakdown: boolean | null;
  tablecloths: boolean | null;
  tablecloth_quantity: number | null;
  bar_package: string | null;
  bar_package_label: string | null;
}

export function useStaffPaidAddons(bookingId: string | undefined) {
  const { staffMember } = useStaffSession();

  return useQuery({
    queryKey: ["staff-paid-addons", staffMember?.id, bookingId],
    enabled: !!staffMember?.id && !!bookingId,
    queryFn: async () => {
      const { data, error } = await staffRpc("staff_get_paid_addons", {
        p_staff_id: staffMember!.id,
        p_booking_id: bookingId,
      });
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as StaffPaidAddon[];
    },
  });
}

// Live Workshop (ClickUp 1dfqjx6y5d8): the producer answers the client's
// production survey: can do + cost per hour, or can't do + why. The RPC
// accepts the Production assignee on the booking, or an admin recording it.
export function useSetProductionReview() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      bookingId,
      decision,
      reason,
      costPerHour,
    }: {
      bookingId: string;
      decision: "can_do" | "cannot_do";
      reason: string;
      costPerHour: number | null;
    }) => {
      const { data, error } = await staffRpc("staff_set_production_review", {
        p_booking_id: bookingId,
        p_decision: decision,
        p_reason: reason.trim() || null,
        p_cost_per_hour: decision === "can_do" ? costPerHour : null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["staff-booking-detail", vars.bookingId] });
      queryClient.invalidateQueries({ queryKey: ["production-review", vars.bookingId] });
    },
  });
}
