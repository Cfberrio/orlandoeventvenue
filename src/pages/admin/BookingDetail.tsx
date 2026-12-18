import { useState, useEffect } from "react";
import { addonInvoiceItemLabels, paidAddonInvoices, paidAddonTotal, type AddonInvoiceLike } from "@/lib/addonInvoice";
import { RecordPaymentDialog } from "@/components/admin/RecordPaymentDialog";
import { SeriesBalanceCard } from "@/components/admin/SeriesBalanceCard";
import { RefundReviewCard } from "@/components/admin/RefundReviewCard";
import { EventCloseCard } from "@/components/admin/EventCloseCard";
import { RescheduleReviewCards } from "@/components/admin/RescheduleReviewCards";
import { EditServicesCard } from "@/components/admin/EditServicesDialog";
import AdminPrepCard from "@/components/admin/AdminPrepCard";
import AdminProductionSurveyCard from "@/components/admin/AdminProductionSurveyCard";
import { tableclothColorLabel } from "@/lib/tableclothPrep";
import { BAR_SETUP_LABEL, bartenderLineLabel, formatClock, hoursBetween } from "@/lib/bookingPricing";
import { amountDue, type ChargeableBooking, type ChargedAddon, formatMoney, paymentRows, totalCharged } from "@/lib/paymentSummary";
import { supabase } from "@/integrations/supabase/client";
import { validateProductionTimes, type ProductionPackage } from "./productionValidation";
import { useParams, Link, useSearchParams, useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Calendar as CalendarComponent } from "@/components/ui/calendar";
import { 
  ArrowLeft, 
  User, 
  Calendar as CalendarIcon, 
  Users, 
  DollarSign,
  CheckCircle,
  FileText,
  Star,
  Paperclip,
  Plus,
  Trash2,
  Mail,
  Phone,
  Building,
  Clock,
  CreditCard,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Pencil
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import ProductionScheduleCard from "@/components/production/ProductionScheduleCard";
import { format, parseISO, isBefore } from "date-fns";
import {
  useBooking,
  useBookingStaffAssignments,
  useBookingHostReports,
  useBookingReviews,
  useBookingAttachments,
  useBookingCleaningReports,
  useBookingAddonInvoices,
  useStaffMembers,
  useUpdateBooking,
  useCreateStaffAssignment,
  useDeleteStaffAssignment,
  useUpdateHostReport,
  useBookingReadiness,
  fetchBookingReadiness,
  invalidateBookingLifecycle,
  type BookingReadiness,
  type StaffAssignment,
} from "@/hooks/useAdminData";
import PreEventReadinessCard from "@/components/admin/PreEventReadinessCard";
import BookingStaffingCard from "@/components/admin/BookingStaffingCard";
import { readinessToastText } from "@/lib/bookingReadiness";
import CreateAddonInvoiceDialog from "@/components/admin/CreateAddonInvoiceDialog";
import BookingEditDialog from "@/components/admin/BookingEditDialog";
import BookingEditHistoryCard from "@/components/admin/BookingEditHistoryCard";
import EventHoursEditDialog from "@/components/admin/EventHoursEditDialog";
import StaffHoursEditDialog from "@/components/admin/StaffHoursEditDialog";
import BarServiceCard from "@/components/admin/BarServiceCard";
import {
  ASSIGNMENT_ROLE_OPTIONS,
  ASSIGNMENT_ROLE_VALUE,
  assignmentRoleLabel,
  assignmentTypeFor,
  defaultAssignmentRoleFor,
} from "@/lib/staffingRoles";
import GuestReportPhotos from "@/components/admin/GuestReportPhotos";
import DriverLicenseTab from "@/components/admin/DriverLicenseTab";
import { usePricing } from "@/hooks/usePricing";
import { getAssignmentHours } from "@/lib/assignmentHours";
import {
  blockLabel,
  blocksInTheWay,
  describeRescheduleResult,
  isReleasableLeaseBlock,
  rescheduleBooking,
  type BlockingBlock,
} from "@/lib/rescheduleBooking";
import { useQueryClient } from "@tanstack/react-query";
import { transitionBooking } from "@/lib/bookingTransition";
import { eventTypeLabel } from "@/lib/eventTypes";
import { humanizeCode, lifecycleLabel } from "@/lib/statusLabels";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

const lifecycleStatuses = [
  "pending",
  "confirmed",
  "pre_event_ready",
  "in_progress",
  "post_event",
  "closed_review_complete",
  "cancelled",
];

const lifecycleLabels: Record<string, string> = {
  pending: "⏳ Pending Review",
  confirmed: "✅ Confirmed",
  pre_event_ready: "🎯 Ready for Event",
  in_progress: "🔴 Event In Progress",
  post_event: "📋 Post Event",
  closed_review_complete: "✔️ Closed",
  cancelled: "❌ Cancelled",
};

const lifecycleColors: Record<string, string> = {
  pending: "bg-yellow-100 text-yellow-800 border-yellow-300",
  confirmed: "bg-blue-100 text-blue-800 border-blue-300",
  pre_event_ready: "bg-green-100 text-green-800 border-green-300",
  in_progress: "bg-red-100 text-red-800 border-red-300",
  post_event: "bg-purple-100 text-purple-800 border-purple-300",
  closed_review_complete: "bg-gray-100 text-gray-800 border-gray-300",
  cancelled: "bg-destructive/20 text-destructive border-destructive/30",
};

const paymentStatusColors: Record<string, string> = {
  pending: "bg-yellow-100 text-yellow-800",
  deposit_paid: "bg-blue-100 text-blue-800",
  fully_paid: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
  refunded: "bg-gray-100 text-gray-800",
  invoiced: "bg-purple-100 text-purple-800",
};

export default function BookingDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { pricing: pp } = usePricing();
  // M-16/M-13: no hardcoded 3.5% fallback; shown only as a hint for what is due.
  const PROC_PCT = pp.processing_fee ? Number(pp.processing_fee).toFixed(2) : "—";
  const { data: booking, isLoading } = useBooking(id!);
  const [searchParams] = useSearchParams();
  const initialTab = searchParams.get("tab") || "review";
  // While a booking waits on checklist/staff acceptance, poll so a staff
  // response from another device moves the lifecycle on screen without a
  // reload (ClickUp 86e3zjfq6).
  const awaitingReadiness =
    booking?.lifecycle_status === "confirmed" || booking?.lifecycle_status === "pre_event_ready";
  const liveRefetch = awaitingReadiness ? 15_000 : false;
  const { data: readiness } = useBookingReadiness(id!, { refetchInterval: liveRefetch });
  const { data: assignments } = useBookingStaffAssignments(id!, { refetchInterval: liveRefetch });
  const { data: hostReports } = useBookingHostReports(id!);
  const { data: cleaningReports } = useBookingCleaningReports(id!);
  const { data: reviews } = useBookingReviews(id!);
  const { data: attachments } = useBookingAttachments(id!);
  const { data: addonInvoices, refetch: refetchAddonInvoices } = useBookingAddonInvoices(id!);
  const paidAddons = paidAddonInvoices(addonInvoices as Array<AddonInvoiceLike & { id: string }> | undefined);
  const paidAddonsTotal = paidAddonTotal(paidAddons);
  const chargeRows = booking ? paymentRows(booking as unknown as ChargeableBooking, paidAddons as ChargedAddon[]) : [];
  // C-19/C-20: internal and external bookings are charged by invoice / outside
  // platform, never through the website deposit+balance checkout.
  const billedOutsideCheckout = booking?.booking_origin === "internal" || booking?.booking_origin === "external";
  const { data: staffMembers } = useStaffMembers({ isActive: true });

  const updateBooking = useUpdateBooking();
  const createAssignment = useCreateStaffAssignment();
  const deleteAssignment = useDeleteStaffAssignment();
  const updateHostReport = useUpdateHostReport();

  // Report expand states
  const [isGuestReportExpanded, setIsGuestReportExpanded] = useState(false);
  const [isCleaningReportExpanded, setIsCleaningReportExpanded] = useState(false);

  // Event hours edit dialog state
  const [eventHoursOpen, setEventHoursOpen] = useState(false);

  // Booking details edit dialog state
  const [editDetailsOpen, setEditDetailsOpen] = useState(false);

  // Per-person staff hours edit dialog state
  const [editingAssignment, setEditingAssignment] = useState<StaffAssignment | null>(null);

  // Form states
  const [newAssignmentStaff, setNewAssignmentStaff] = useState("");
  const [newAssignmentRole, setNewAssignmentRole] = useState("");
  // True once the admin picks the role by hand: picking the person after that
  // must not overwrite it with the person's default.
  const [roleChosenByHand, setRoleChosenByHand] = useState(false);
  const [newAssignmentCleaningType, setNewAssignmentCleaningType] = useState<string>("");
  const [hasCelebrationSurcharge, setHasCelebrationSurcharge] = useState(false);
  const [celebrationSurchargeAmount, setCelebrationSurchargeAmount] = useState<string>("");

  // Assistant task states
  const DEFAULT_ASSISTANT_TASK = { id: crypto.randomUUID(), name: "Set Up & Break Down Tables and Chairs", completed: false };
  const [assistantTasks, setAssistantTasks] = useState<Array<{ id: string; name: string; completed: boolean }>>([
    DEFAULT_ASSISTANT_TASK,
  ]);
  const [newTaskName, setNewTaskName] = useState("");

  // Reschedule state
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleData, setRescheduleData] = useState({
    date: "",
    // booking_type removed - never changes
    start_time: "",
    end_time: "",
    reason: "",
  });
  const [rescheduleLoading, setRescheduleLoading] = useState(false);
  // Calendar blocks that refused the last attempt, and the lease ones ticked to free.
  const [rescheduleBlocks, setRescheduleBlocks] = useState<BlockingBlock[]>([]);
  const [releaseIds, setReleaseIds] = useState<string[]>([]);
  const clearRescheduleBlocks = () => {
    setRescheduleBlocks([]);
    setReleaseIds([]);
  };
  // Another date or time means other blocks: never carry a tick over.
  useEffect(() => {
    setRescheduleBlocks([]);
    setReleaseIds([]);
  }, [rescheduleData.date, rescheduleData.start_time, rescheduleData.end_time]);
  const [rescheduleInitialized, setRescheduleInitialized] = useState(false);

  // Confirmation checklist states
  const [scheduleAvailability, setScheduleAvailability] = useState(false);
  const [staffingAvailability, setStaffingAvailability] = useState(false);
  const [eventTypeConflicts, setEventTypeConflicts] = useState(false);

  // Post-event close state
  const [reviewReceived, setReviewReceived] = useState(false);

  // Record payment (outside Stripe) dialog — M-7/M-8
  const [showDepositModal, setShowDepositModal] = useState(false);
  const [showAddonInvoiceDialog, setShowAddonInvoiceDialog] = useState(false);

  // Cancellation state
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  // E-4: a move outside the normal flow is a correction and needs a reason.
  const [correction, setCorrection] = useState<{ to: string; reason: string } | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  // Send balance payment state
  const [sendingBalancePayment, setSendingBalancePayment] = useState(false);

  // Production configuration state (for external bookings)
  const [showProductionDialog, setShowProductionDialog] = useState(false);
  const [productionPackage, setProductionPackage] = useState<string>("none");
  const [productionStartTime, setProductionStartTime] = useState("");
  const [productionEndTime, setProductionEndTime] = useState("");
  const [productionLoading, setProductionLoading] = useState(false);

  const assignmentIsCustodial = newAssignmentRole === ASSIGNMENT_ROLE_VALUE.cleaning;
  const celebrationAmount = parseFloat(celebrationSurchargeAmount);

  // check feature
  const assignmentCheck = useCheckFeature([
    { name: "assignment-staff", ok: !!newAssignmentStaff, label: "staff member", message: "Please choose a staff member." },
    { name: "assignment-role", ok: !!newAssignmentRole, label: "assignment role", message: "Please choose an assignment role." },
    {
      name: "cleaning-type",
      ok: !assignmentIsCustodial || !!newAssignmentCleaningType,
      label: "cleaning type",
      message: "Please choose a cleaning type.",
    },
    {
      name: "celebration-surcharge",
      ok: !assignmentIsCustodial || !hasCelebrationSurcharge || (!isNaN(celebrationAmount) && celebrationAmount >= 20 && celebrationAmount <= 70),
      label: "celebration surcharge",
      message: "Please enter a celebration surcharge between 20 and 70 dollars.",
    },
  ]);

  // check feature
  const assistantTaskCheck = useCheckFeature([
    { name: "assistant-task", ok: !!newTaskName.trim(), label: "task name", message: "Please enter a task name." },
  ]);

  const rescheduleTimesOutOfOrder =
    !!rescheduleData.start_time && !!rescheduleData.end_time && rescheduleData.end_time <= rescheduleData.start_time;

  // check feature
  const rescheduleCheck = useCheckFeature([
    { name: "reschedule-date", ok: !!rescheduleData.date, label: "new date", message: "Please choose a new date." },
    {
      name: "reschedule-start",
      ok: booking?.booking_type !== "hourly" || !!rescheduleData.start_time,
      label: "start time",
      message: "Please enter a start time.",
    },
    {
      name: "reschedule-end",
      ok: (booking?.booking_type !== "hourly" || !!rescheduleData.end_time) && !rescheduleTimesOutOfOrder,
      label: "end time",
      message: rescheduleData.end_time ? "Please enter an end time after the start time." : "Please enter an end time.",
    },
  ]);

  // check feature
  const correctionCheck = useCheckFeature([
    {
      name: "correction-reason",
      ok: !!correction?.reason.trim(),
      label: "correction reason",
      message: "Please enter why the status is being corrected.",
    },
  ]);

  const productionValidationError = booking
    ? validateProductionTimes(productionPackage as ProductionPackage, productionStartTime, productionEndTime, booking)
    : null;

  // check feature
  const productionCheck = useCheckFeature([
    {
      name: "production-times",
      ok: !productionValidationError,
      label: "production times",
      message: productionValidationError?.description || productionValidationError?.title || "Please enter valid production times.",
    },
  ]);

  const handleSendBalancePayment = async () => {
    if (!booking) return;
    setSendingBalancePayment(true);
    try {
      const { data, error } = await supabase.functions.invoke(
        "create-balance-payment-link",
        { body: { booking_id: booking.id, send_email: true } }
      );

      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast(data?.email_sent_by === "failed" ? {
        title: "Link created, but the email did not go out",
        description: "The link is copied to your clipboard. Send it to the guest by hand.",
        variant: "destructive",
      } : {
        title: "Balance payment link sent",
        description: data?.email_sent_by === "direct"
          ? `Email sent to ${data.customer_email || booking.email}`
          : `GoHighLevel is emailing the link to ${data?.customer_email || booking.email}`,
      });

      if (data?.payment_url) {
        try {
          await navigator.clipboard.writeText(data.payment_url);
          toast({ title: "Payment link copied to clipboard" });
        } catch {
          toast({
            title: "Payment link ready",
            description: data.payment_url,
          });
        }
      }
    } catch (error) {
      console.error("Failed to send balance payment:", error);
      toast({
        title: "Failed to send balance payment",
        description: String(error),
        variant: "destructive",
      });
    } finally {
      setSendingBalancePayment(false);
    }
  };

  // Initialize reschedule data when booking loads
  useEffect(() => {
    if (booking && !rescheduleInitialized) {
      setRescheduleData({
        date: booking.event_date,
        // booking_type removed - never changes
        start_time: booking.start_time || "",
        end_time: booking.end_time || "",
        reason: "",
      });
      setRescheduleInitialized(true);
    }
  }, [booking, rescheduleInitialized]);

  // The DB recomputes lifecycle on staff responses; when the polled readiness
  // disagrees with the cached booking, refresh everything that depends on it.
  useEffect(() => {
    if (booking && readiness?.lifecycle_status && readiness.lifecycle_status !== booking.lifecycle_status) {
      invalidateBookingLifecycle(queryClient, booking.id);
    }
  }, [booking, readiness?.lifecycle_status, queryClient]);

  // 1dfqjx6vh17: staff often confirm by phone or text instead of the portal.
  // The office records that answer here (audited as recorded by the office);
  // the DB then applies the readiness rule exactly as for a portal answer.
  const [recordingResponseId, setRecordingResponseId] = useState<string | null>(null);
  const recordStaffResponse = async (assignmentId: string, staffName: string, response: "accepted" | "rejected") => {
    if (!booking) return;
    if (response === "rejected" && !window.confirm(`Record that ${staffName} declined this booking? Their unpaid pay for it is removed.`)) {
      return;
    }
    setRecordingResponseId(assignmentId);
    try {
      const { error } = await supabase.rpc("admin_record_staff_response" as never, {
        p_assignment_id: assignmentId,
        p_response: response,
        p_note: response === "accepted" ? "Confirmed outside the staff portal" : "Declined outside the staff portal",
      } as never);
      if (error) throw error;
      invalidateBookingLifecycle(queryClient, booking.id);
      toast({ title: response === "accepted" ? `${staffName}: acceptance recorded` : `${staffName}: decline recorded` });
    } catch (err) {
      toast({
        title: "Response not recorded",
        description: err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err),
        variant: "destructive",
      });
    } finally {
      setRecordingResponseId(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-muted-foreground">Loading booking details...</p>
        </div>
      </div>
    );
  }

  if (!booking) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <p className="text-xl font-semibold text-foreground mb-2">Booking not found</p>
          <Link to="/admin/bookings">
            <Button variant="outline">Back to Bookings</Button>
          </Link>
        </div>
      </div>
    );
  }

  const hasBarPackage = !!booking.bar_package && booking.bar_package !== "none";

  // Helper to trigger automation ONLY on false->true transition
  const triggerAutomationIfNeeded = async (wasPreEventReady: boolean) => {
    if (!wasPreEventReady) {
      console.log("Triggering booking automation (pre_event_ready: false -> true)");
      const { data, error } = await supabase.functions.invoke("trigger-booking-automation", {
        body: { booking_id: booking.id },
      });
      if (error) {
        console.error("trigger-booking-automation failed:", error);
        toast({ title: "⚠️ Automation scheduling may have failed", variant: "destructive" });
      } else {
        console.log("trigger-booking-automation OK:", data);
      }
    } else {
      console.log("Skipping automation trigger - already pre_event_ready=true");
    }
  };

  const handleStatusChange = async (newStatus: string) => {
    // M-9: cancelling is never a bare status write; it goes through the
    // cancel flow (staff, links, jobs, guest email, refund review).
    if (newStatus === "cancelled") {
      setShowCancelDialog(true);
      return;
    }
    try {
      // Bar service no longer blocks pre_event_ready; vendor can be assigned at any time.

      const wasPreEventReady = booking.pre_event_ready === "true";

      // E-4 (86e40ach2): one server function changes the lifecycle, checks the
      // move is allowed and records it.
      const res = await transitionBooking(supabase as never, booking.id, newStatus);
      if (!res.ok) {
        if (res.needsCorrection) {
          correctionCheck.reset();
          setCorrection({ to: newStatus, reason: "" });
          return;
        }
        throw new Error(res.error);
      }
      await queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
      
      // If changing to pre_event_ready, trigger full automation
      if (newStatus === "pre_event_ready") {
        await triggerAutomationIfNeeded(wasPreEventReady);
      }
      
      // Always sync to GHL on status change
      await supabase.functions.invoke("sync-to-ghl", {
        body: { booking_id: booking.id },
      });
      
      toast({ title: "Status updated successfully" });
    } catch (error) {
      // The DB gate explains why (e.g. "Cannot move to Pre-Event Ready:
      // Waiting for staff to accept: ...").
      toast({
        title: "Failed to update status",
        description: error instanceof Error ? error.message : (error as { message?: string })?.message,
        variant: "destructive",
      });
    }
  };

  const submitCorrection = async () => {
    if (!correction) return;
    if (!correctionCheck.run()) return;
    if (!correction.reason.trim()) {
      return;
    }
    const res = await transitionBooking(supabase as never, booking.id, correction.to, {
      reason: correction.reason,
      force: true,
    });
    if (!res.ok) {
      toast({ title: "Status not corrected", description: res.error, variant: "destructive" });
      return;
    }
    setCorrection(null);
    correctionCheck.reset();
    await queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
    await supabase.functions.invoke("sync-to-ghl", { body: { booking_id: booking.id } });
    toast({ title: "Status corrected", description: "The correction and its reason are in the booking history." });
  };

  const fetchReadiness = async (): Promise<BookingReadiness | null> => {
    try {
      return await fetchBookingReadiness(booking.id);
    } catch (error) {
      console.error("booking_readiness failed:", error);
      return null;
    }
  };

  const handleMarkPreEventReady = async () => {
    try {
      // Bar service no longer blocks pre_event_ready.
      const wasPreEventReady = booking.pre_event_ready === "true";
      
      // Only the checklist. Lifecycle moves to pre_event_ready in the DB once
      // every selected staff member has accepted (ClickUp 86e3zjfq6).
      await updateBooking.mutateAsync({
        id: booking.id,
        updates: { pre_event_ready: "true" },
      });
      
      // Trigger automation only if transitioning from false to true
      await triggerAutomationIfNeeded(wasPreEventReady);
      
      // Always sync to GHL
      await supabase.functions.invoke("sync-to-ghl", {
        body: { booking_id: booking.id },
      });
      
      toast({ title: "Checklist complete", description: readinessToastText(await fetchReadiness()) });
    } catch {
      toast({ title: "Failed to update", variant: "destructive" });
    }
  };

  const handleConfirmationCheck = async (
    field: "schedule" | "staffing" | "conflicts",
    checked: boolean
  ) => {
    const newSchedule = field === "schedule" ? checked : scheduleAvailability;
    const newStaffing = field === "staffing" ? checked : staffingAvailability;
    const newConflicts = field === "conflicts" ? checked : eventTypeConflicts;

    if (field === "schedule") setScheduleAvailability(checked);
    if (field === "staffing") setStaffingAvailability(checked);
    if (field === "conflicts") setEventTypeConflicts(checked);

    if (newSchedule && newStaffing && newConflicts) {
      try {
        // Bar service no longer blocks pre_event_ready.
        const wasPreEventReady = booking.pre_event_ready === "true";
        
        await updateBooking.mutateAsync({
          id: booking.id,
          updates: { pre_event_ready: "true" },
        });
        
        // Trigger automation only if transitioning from false to true
        await triggerAutomationIfNeeded(wasPreEventReady);
        
        // Always sync to GHL
        await supabase.functions.invoke("sync-to-ghl", {
          body: { booking_id: booking.id },
        });
        
        toast({ title: "✅ Checklist complete", description: readinessToastText(await fetchReadiness()) });
      } catch {
        toast({ title: "Failed to save checklist", variant: "destructive" });
      }
    }
  };

  const handleReviewReceivedCheck = async (checked: boolean) => {
    setReviewReceived(checked);
    if (checked) {
      try {
        const res = await transitionBooking(supabase as never, booking.id, "closed_review_complete");
        if (!res.ok) throw new Error(res.error);
        await queryClient.invalidateQueries({ queryKey: ["booking", booking.id] });
        toast({ title: "Booking closed successfully" });
      } catch (error) {
        setReviewReceived(false);
        toast({
          title: "Failed to close booking",
          description: error instanceof Error ? error.message : undefined,
          variant: "destructive",
        });
      }
    }
  };

  const ASSISTANT_PAYROLL_RATE = 80;

  const calculatePayrollPreview = () => {
    if (!newAssignmentCleaningType) return 0;
    
    const baseRates: Record<string, number> = {
      touch_up: 40,
      regular: 80,
      deep: 150,
    };
    
    const base = baseRates[newAssignmentCleaningType] || 0;
    const surcharge = hasCelebrationSurcharge ? parseFloat(celebrationSurchargeAmount || "0") : 0;
    
    return base + surcharge;
  };

  const handleAddAssignment = async () => {
    // M-5: a second click while the first insert is in flight created the
    // same assignment twice (VDGPSR, JTURTY: double pay).
    if (createAssignment.isPending) return;
    if (!assignmentCheck.run()) return;
    if (!newAssignmentStaff || !newAssignmentRole) {
      return;
    }
    
    // The role picked decides the extra fields, not the person's staff type:
    // keyed on the staff type, a Custodial person added as Production was
    // stored as a cleaning job (and counted as Cleaning), and anyone else added
    // as Custodial got no cleaning type (ClickUp 1dfqjx6y5nt).
    const isAssistantRole = newAssignmentRole === ASSIGNMENT_ROLE_VALUE.assistant;
    const isCustodialRole = newAssignmentRole === ASSIGNMENT_ROLE_VALUE.cleaning;
    const isBartenderRole = newAssignmentRole === ASSIGNMENT_ROLE_VALUE.bartender;

    if (isCustodialRole && !newAssignmentCleaningType) {
      return;
    }

    // A booking with a bar package gets its bartender from the Bar Service
    // card: that path sets bar_vendor_id and the client-contact task the
    // Pre-Event Ready gate checks. A second bartender row here would not.
    if (isBartenderRole && hasBarPackage) {
      toast({
        title: "Assign the bartender in the Bar Service card",
        description: "This booking has bar service. The Bar Service card assigns the vendor and tracks the client contact.",
        variant: "destructive",
      });
      return;
    }
    
    // Validate celebration surcharge range
    if (isCustodialRole && hasCelebrationSurcharge) {
      const amount = parseFloat(celebrationSurchargeAmount);
      if (isNaN(amount) || amount < 20 || amount > 70) {
        return;
      }
    }
    
    try {
      const assignmentData: any = {
        booking_id: booking.id,
        staff_id: newAssignmentStaff,
        assignment_role: newAssignmentRole,
        assignment_type: assignmentTypeFor(newAssignmentRole),
      };
      
      // Add cleaning fields if Cleaning
      if (isCustodialRole) {
        assignmentData.cleaning_type = newAssignmentCleaningType;
        assignmentData.celebration_surcharge = hasCelebrationSurcharge 
          ? parseFloat(celebrationSurchargeAmount) 
          : 0;
      }

      // Add tasks if Assistant
      if (isAssistantRole) {
        assignmentData.tasks = assistantTasks;
      }
      
      await createAssignment.mutateAsync(assignmentData);
      
      // Reset form
      setNewAssignmentStaff("");
      setNewAssignmentRole("");
      setRoleChosenByHand(false);
      setNewAssignmentCleaningType("");
      setHasCelebrationSurcharge(false);
      setCelebrationSurchargeAmount("");
      setAssistantTasks([{ id: crypto.randomUUID(), name: "Set Up & Break Down Tables and Chairs", completed: false }]);
      setNewTaskName("");
      assignmentCheck.reset();
      assistantTaskCheck.reset();
      
      toast({ title: "Staff assigned and notification sent" });
    } catch (error: any) {
      const errorMessage = error?.message || "Failed to assign staff";
      toast({ title: errorMessage, variant: "destructive" });
    }
  };

  const handleDeleteAssignment = async (assignmentId: string) => {
    try {
      await deleteAssignment.mutateAsync({ id: assignmentId, bookingId: booking.id });
      toast({ title: "Staff removed" });
    } catch (err) {
      // ST2-19: e.g. "This assignment has paid pay lines, so it cannot be deleted."
      toast({
        title: "Failed to remove staff",
        description: err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err),
        variant: "destructive",
      });
    }
  };

  const handleForceSyncHostReport = async () => {
    try {
      toast({ title: "Triggering host report sync..." });
      
      // First call schedule-balance-payment to set host_report_step
      const { data: scheduleResult, error: scheduleError } = await supabase.functions.invoke(
        "schedule-balance-payment",
        { body: { booking_id: booking.id } }
      );
      
      if (scheduleError) {
        console.error("schedule-balance-payment error:", scheduleError);
        throw scheduleError;
      }
      
      console.log("schedule-balance-payment result:", scheduleResult);
      
      // Then sync to GHL
      const { error: syncError } = await supabase.functions.invoke("sync-to-ghl", {
        body: { booking_id: booking.id, force_host_report_completed: true },
      });
      
      if (syncError) {
        console.error("sync-to-ghl error:", syncError);
        throw syncError;
      }
      
      toast({ 
        title: "Host report sync completed",
        description: scheduleResult?.host_report_step 
          ? `Step set to: ${scheduleResult.host_report_step}` 
          : "Check booking for updated host_report_step"
      });
      
      // Refetch booking data
      window.location.reload();
    } catch (error) {
      console.error("Force sync error:", error);
      toast({ 
        title: "Failed to sync host report", 
        description: String(error),
        variant: "destructive" 
      });
    }
  };

  const handleReschedule = async () => {
    if (rescheduleLoading) return;
    if (!rescheduleCheck.run()) return;
    setRescheduleLoading(true);

    try {
      const result = await rescheduleBooking(supabase, {
        booking_id: booking.id,
        event_date: rescheduleData.date,
        // booking_type removed - never changes
        start_time: rescheduleData.start_time || null,
        end_time: rescheduleData.end_time || null,
        reason: rescheduleData.reason || null,
        ...(releaseIds.length > 0 ? { release_block_ids: releaseIds } : {}),
      });

      if (!result.ok && (result.error === "blocked_date" || result.error === "lease_blocks_changed")) {
        // Show what is in the way, so lease hours can be freed right here.
        const { data: blocks, error: blocksError } = await supabase
          .from("availability_blocks")
          .select("*, bookings(status)")
          .lte("start_date", rescheduleData.date)
          .gte("end_date", rescheduleData.date)
          .order("start_time", { ascending: true });
        if (blocksError) console.error("Could not load the blocks on that date:", blocksError);
        setReleaseIds([]);
        setRescheduleBlocks(
          blocksInTheWay((blocks ?? []) as unknown as BlockingBlock[], {
            bookingId: booking.id,
            bookingType: booking.booking_type,
            date: rescheduleData.date,
            start: rescheduleData.start_time || null,
            end: rescheduleData.end_time || null,
          }),
        );
      }

      const outcome = describeRescheduleResult(result);
      toast({
        title: outcome.title,
        description: outcome.description,
        variant: outcome.variant,
      });
      if (!outcome.success) return;

      setRescheduleOpen(false);
      clearRescheduleBlocks();
      rescheduleCheck.reset();
      // Refetch instead of reloading the page, so a follow-up warning toast
      // stays visible.
      await queryClient.invalidateQueries();
    } catch (error) {
      console.error("Reschedule error:", error);
      toast({
        title: "Failed to reschedule booking",
        description: String(error),
        variant: "destructive",
      });
    } finally {
      setRescheduleLoading(false);
    }
  };

  const handleSaveProduction = async () => {
    if (productionLoading) return;
    if (!productionCheck.run()) return;
    // Admins may set any production duration (no 4-hour minimum). Shared,
    // unit-tested rules live in validateProductionTimes.
    if (productionValidationError) {
      return;
    }

    setProductionLoading(true);
    
    try {
      const updates = {
        package: productionPackage as "none" | "basic" | "led" | "workshop",
        package_start_time: productionPackage === "none" ? null : productionStartTime,
        package_end_time: productionPackage === "none" ? null : productionEndTime,
        package_cost: 0, // Always 0 for external bookings
      };
      
      const { error } = await supabase
        .from("bookings")
        .update(updates)
        .eq("id", booking.id);
      
      if (error) throw error;
      
      toast({
        title: "✓ Production Configuration Updated",
        description: productionPackage === "none" 
          ? "Production removed from this booking" 
          : `${productionPackage.charAt(0).toUpperCase() + productionPackage.slice(1)} package configured`,
      });
      
      setShowProductionDialog(false);
      productionCheck.reset();
      
      // Refresh booking data
      window.location.reload();
    } catch (error) {
      console.error("Error updating production configuration:", error);
      toast({
        title: "Error",
        description: "Failed to update production configuration",
        variant: "destructive",
      });
    } finally {
      setProductionLoading(false);
    }
  };

  const handleCancelBooking = async () => {
    setIsCancelling(true);
    
    try {
      console.log(`Cancelling booking: ${booking.id}`);
      
      const { data, error } = await supabase.functions.invoke("cancel-booking", {
        body: { booking_id: booking.id },
      });

      if (error) {
        throw new Error(error.message || "Failed to cancel booking");
      }

      if (!data?.ok) {
        throw new Error(data?.error || "Cancellation failed");
      }

      toast({
        title: "Booking Cancelled Successfully",
        description:
          `Reservation ${booking.reservation_number} has been cancelled. Guest has been notified.` +
          (Number(data.collected_total) > 0
            ? ` $${Number(data.collected_total).toFixed(2)} was collected: record the refund decision on this page.`
            : ""),
      });

      if (Array.isArray(data.cleanup_warnings) && data.cleanup_warnings.length > 0) {
        toast({
          title: "Cancelled, but some Stripe links could not be closed",
          description: `${data.cleanup_warnings.join("; ")}. Expire them in Stripe; any payment that still lands will show up for a refund decision.`,
          variant: "destructive",
        });
      }

      setShowCancelDialog(false);

      // Reload booking data to show updated status
      window.location.reload();
      
    } catch (error) {
      console.error("Cancellation error:", error);
      toast({
        title: "Failed to Cancel Booking",
        description: error instanceof Error ? error.message : "An unknown error occurred",
        variant: "destructive",
      });
    } finally {
      setIsCancelling(false);
    }
  };

  const hostReport = hostReports?.[0];
  const cleaningReport = cleaningReports?.[0];

  return (
    <div className="space-y-6">
      {/* Header */}
      {/* Wraps on a phone (OEV Ops app): actions drop below the title. */}
      <div className="flex flex-wrap items-start gap-4">
        <Link
          to="/admin/bookings"
          aria-label="Back"
          onClick={(e) => {
            // Back to where the admin came from (the phone pipeline, the
            // schedule...); the bookings list only on a direct open.
            // Cmd/Ctrl/middle click keeps "open in a new tab".
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            if ((window.history.state?.idx ?? 0) > 0) {
              e.preventDefault();
              navigate(-1);
            }
          }}
        >
          <Button variant="ghost" size="icon" className="hover:bg-accent" tabIndex={-1}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
        </Link>
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-3 mb-1">
            <h1 className="text-2xl font-bold text-foreground break-words">{booking.full_name}</h1>
            {booking.reservation_number ? (
              <Badge variant="outline" className="font-mono">
                {booking.reservation_number}
              </Badge>
            ) : booking.booking_origin === "internal" ? (
              <Badge variant="outline">Internal</Badge>
            ) : null}
          </div>
          <p className="text-muted-foreground flex flex-wrap items-center gap-2">
            <CalendarIcon className="h-4 w-4" />
            {format(new Date(booking.event_date + 'T00:00:00'), "EEEE, MM/dd/yyyy")}
            <span className="mx-1">•</span>
            {eventTypeLabel(booking.event_type, booking.event_type_other)}
          </p>
          {(booking.status === "cancelled") !== (booking.lifecycle_status === "cancelled") && (
            <div className="flex items-start gap-2 mt-2 px-3 py-1.5 bg-amber-100 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-700 rounded-md max-w-xl">
              <AlertTriangle className="h-4 w-4 mt-0.5 text-amber-700 dark:text-amber-400 shrink-0" />
              <span className="text-sm text-amber-900 dark:text-amber-200">
                Status mismatch: this booking is{" "}
                {booking.status === "cancelled" ? "cancelled" : `"${humanizeCode(booking.status)}"`} in one record and{" "}
                "{lifecycleLabel(booking.lifecycle_status)}" in the other. Some actions may be hidden. It is waiting on an office decision; don't change it from here.
              </span>
            </div>
          )}
          {booking.payment_status === "pending" && (
            <div className="flex items-center gap-2 mt-2 px-3 py-1.5 bg-red-100 dark:bg-red-900/30 border border-red-300 dark:border-red-700 rounded-md w-fit">
              <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400" />
              <span className="text-sm font-semibold text-red-700 dark:text-red-400">LEAD - No Deposit Received</span>
            </div>
          )}
        </div>
        
        {/* Status Selector with visual styling */}
        <div className="flex w-full flex-col items-start gap-2 sm:w-auto sm:items-end">
          <Badge className={`text-sm px-3 py-1 ${lifecycleColors[booking.lifecycle_status] || ""}`}>
            {lifecycleLabels[booking.lifecycle_status] || booking.lifecycle_status}
          </Badge>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                rescheduleCheck.reset();
                setRescheduleOpen(true);
              }}
              disabled={
                booking.status === "cancelled" || booking.status === "completed"
              }
            >
              <CalendarIcon className="mr-2 h-4 w-4" />
              Reschedule
            </Button>
            {booking.status !== "completed" && booking.status !== "cancelled" && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setShowCancelDialog(true)}
                disabled={isCancelling}
              >
                <AlertTriangle className="mr-2 h-4 w-4" />
                Cancel Booking
              </Button>
            )}
            <Select value="" onValueChange={handleStatusChange}>
              <SelectTrigger className="w-48" aria-label="Change status">
                <SelectValue placeholder="Change status…" />
              </SelectTrigger>
              <SelectContent>
                {lifecycleStatuses.filter((status) => status !== booking.lifecycle_status).map((status) => (
                  <SelectItem key={status} value={status}>
                    {lifecycleLabels[status] || status.replace(/_/g, " ")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      <Tabs defaultValue={initialTab} className="space-y-4">
        {/* Phones: short labels so all five fit; narrower ones scroll sideways. */}
        <div className="-mx-4 overflow-x-auto px-4 lg:mx-0 lg:px-0">
        <TabsList className="bg-muted/50 p-1 w-max max-md:min-w-full max-md:justify-between">
          <TabsTrigger value="review" className="max-md:px-2 data-[state=active]:bg-background">
            <span className="max-md:hidden">📋&nbsp;</span>Review
          </TabsTrigger>
          <TabsTrigger value="checklist" className="max-md:px-2 data-[state=active]:bg-background">
            <span className="max-md:hidden">✅&nbsp;</span>Checklist
          </TabsTrigger>
          <TabsTrigger value="staff" className="max-md:px-2 data-[state=active]:bg-background">
            <span className="max-md:hidden">👥&nbsp;</span>Staff
          </TabsTrigger>
          <TabsTrigger value="reports" className="max-md:px-2 data-[state=active]:bg-background">
            <span className="max-md:hidden">📝&nbsp;</span>Reports
          </TabsTrigger>
          <TabsTrigger value="license" className="max-md:px-2 data-[state=active]:bg-background">
            <span className="max-md:hidden">🪪 Driver's&nbsp;</span>License
          </TabsTrigger>
        </TabsList>
        </div>

        {/* Review Tab */}
        <TabsContent value="review" className="space-y-4">
          <EventCloseCard booking={booking} />
          <RefundReviewCard booking={booking} />
          <RescheduleReviewCards booking={booking} />
          <EditServicesCard booking={booking} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Contact Information */}
            <Card className="border-l-4 border-l-blue-500">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center justify-between gap-2 text-lg">
                  <span className="flex items-center gap-2">
                    <User className="h-5 w-5 text-blue-500" />
                    Contact Information
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditDetailsOpen(true)}
                    disabled={booking.status === "cancelled"}
                  >
                    <Pencil className="mr-2 h-3.5 w-3.5" />
                    Edit
                  </Button>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center gap-3">
                  <User className="h-4 w-4 text-muted-foreground" />
                  <span className="font-medium">{booking.full_name}</span>
                </div>
                <div className="flex items-center gap-3">
                  <Mail className="h-4 w-4 text-muted-foreground" />
                  <a href={`mailto:${booking.email}`} className="text-primary hover:underline">
                    {booking.email}
                  </a>
                </div>
                <div className="flex items-center gap-3">
                  <Phone className="h-4 w-4 text-muted-foreground" />
                  <a href={`tel:${booking.phone}`} className="text-primary hover:underline">
                    {booking.phone}
                  </a>
                </div>
                {booking.company && (
                  <div className="flex items-center gap-3">
                    <Building className="h-4 w-4 text-muted-foreground" />
                    <span>{booking.company}</span>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Event Details */}
            <Card className="border-l-4 border-l-purple-500">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center justify-between gap-2 text-lg">
                  <span className="flex items-center gap-2">
                    <CalendarIcon className="h-5 w-5 text-purple-500" />
                    Event Details
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditDetailsOpen(true)}
                    disabled={booking.status === "cancelled"}
                  >
                    <Pencil className="mr-2 h-3.5 w-3.5" />
                    Edit
                  </Button>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">Date</p>
                    <p className="font-medium">{format(new Date(booking.event_date + 'T00:00:00'), "MM/dd/yyyy")}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">Time</p>
                    <p className="font-medium flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {booking.start_time ? `${booking.start_time.slice(0, 5)} - ${booking.end_time?.slice(0, 5) || "?"}` : "All day"}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">Event Type</p>
                    <p className="font-medium">{eventTypeLabel(booking.event_type, booking.event_type_other)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">Guests</p>
                    <p className="font-medium flex items-center gap-1">
                      <Users className="h-3 w-3" />
                      {booking.number_of_guests} people
                    </p>
                  </div>
                </div>
                <div className="pt-2 border-t">
                  <p className="text-xs text-muted-foreground uppercase tracking-wide">Booking Type</p>
                  <Badge variant="outline" className="mt-1">
                    {booking.booking_type === "hourly" ? "⏱️ Hourly" : "📅 Full Day"}
                  </Badge>
                </div>
              </CardContent>
            </Card>

            {/* Services */}
            <Card className="border-l-4 border-l-orange-500">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Users className="h-5 w-5 text-orange-500" />
                  Services & Add-ons
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Package</span>
                    <Badge variant={booking.package && booking.package !== "none" ? "default" : "secondary"}>
                      {booking.package === "none" || !booking.package ? "No Package" :
                      booking.package === "basic" ? `Basic Package: $${pp.package_basic}/hr` :
                      booking.package === "led" ? `LED Package: $${pp.package_led}/hr` :
                      booking.package === "workshop" ? `Workshop Package: $${pp.package_workshop}/hr` :
                       booking.package}
                    </Badge>
                  </div>
                  {booking.package && booking.package !== "none" && booking.package_start_time && booking.package_end_time && (
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground text-sm">Package Hours</span>
                      <Badge className="bg-purple-600 text-white flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {booking.package_start_time.slice(0, 5)} - {booking.package_end_time.slice(0, 5)}
                      </Badge>
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Setup & Breakdown</span>
                  <Badge variant={booking.setup_breakdown ? "default" : "secondary"}>
                    {booking.setup_breakdown ? "✓ Included" : "Not included"}
                  </Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Tablecloths</span>
                  <Badge variant={booking.tablecloths ? "default" : "secondary"}>
                    {booking.tablecloths
                      ? `✓ ${booking.tablecloth_quantity} cloths · ${tableclothColorLabel((booking as { tablecloth_color?: string | null }).tablecloth_color)}`
                      : paidAddons.some((a) => a.tablecloths)
                        ? "Added by add-on (below)"
                        : "Not included"}
                  </Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Alcohol served</span>
                  <Badge variant={booking.alcohol_served ? "default" : "secondary"}>
                    {booking.alcohol_served ? "Yes, OEV bartender" : "No"}
                  </Badge>
                </div>
                {booking.alcohol_served && (
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Bartender hours</span>
                    <Badge variant="default">
                      {booking.bartender_start_time && booking.bartender_end_time
                        ? `${formatClock(booking.bartender_start_time)} – ${formatClock(booking.bartender_end_time)}`
                        : "Not set"}
                    </Badge>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Bar Setup</span>
                  <Badge variant={booking.bar_setup ? "default" : "secondary"}>
                    {booking.bar_setup ? "✓ Included" : "Not included"}
                  </Badge>
                </div>
                {/* Legacy flag (before 2026-12): "beer and/or wine at our event". */}
                {booking.beer_wine_service && !booking.alcohol_served && (
                  <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-md p-3">
                    <p className="text-sm text-amber-800 dark:text-amber-300 font-medium">⚠️ Beer & Wine Preparation Required</p>
                    <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
                      Client requires beer/wine service. OEV staff must set up and serve. Coordinate bartender assignment and supplies before the event.
                    </p>
                  </div>
                )}
                {booking.client_notes && (
                  <div className="pt-2 border-t">
                    <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">Client Notes</p>
                    <p className="text-sm bg-muted/50 p-2 rounded">{booking.client_notes}</p>
                  </div>
                )}
                {paidAddons.length > 0 && (
                  <div className="pt-2 border-t space-y-1">
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">Added after booking (paid add-on invoices)</p>
                    {paidAddons.map((invoice) => (
                      <div key={invoice.id} className="flex justify-between text-sm">
                        <span>{addonInvoiceItemLabels(invoice).join(" + ") || "Add-On Invoice"}</span>
                        <span className="font-medium">${Number(invoice.total_amount).toFixed(2)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <AdminPrepCard booking={booking as typeof booking & { tablecloth_color?: string | null }} addonInvoices={addonInvoices} />

            <AdminProductionSurveyCard
              bookingId={booking.id}
              productionSurvey={(booking as typeof booking & { production_survey?: unknown }).production_survey}
            />

            {/* Production Configuration - Only for External Bookings */}
            {booking.booking_origin === "external" && (
              <Card className="border-l-4 border-l-purple-500">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Users className="h-5 w-5 text-purple-500" />
                    Production Configuration
                  </CardTitle>
                  <p className="text-sm text-muted-foreground">
                    Configure production package and hours for staff scheduling
                  </p>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Production Package</span>
                    <Badge variant={booking.package !== "none" ? "default" : "secondary"}>
                      {booking.package === "none" ? "No Production" : 
                      booking.package === "basic" ? `Basic ($${pp.package_basic}/hr)` :
                      booking.package === "led" ? `LED ($${pp.package_led}/hr)` :
                      booking.package === "workshop" ? `Workshop ($${pp.package_workshop}/hr)` :
                       booking.package || "None"}
                    </Badge>
                  </div>
                  {booking.package !== "none" && booking.package_start_time && booking.package_end_time && (
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Production Hours</span>
                      <Badge className="bg-purple-600 text-white flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {booking.package_start_time.slice(0, 5)} - {booking.package_end_time.slice(0, 5)}
                      </Badge>
                    </div>
                  )}
                  <Button 
                    onClick={() => {
                      productionCheck.reset();
                      setProductionPackage(booking.package || "none");
                      setProductionStartTime(booking.package_start_time?.slice(0, 5) || "");
                      setProductionEndTime(booking.package_end_time?.slice(0, 5) || "");
                      setShowProductionDialog(true);
                    }}
                    variant="outline"
                    size="sm"
                    className="w-full"
                  >
                    {booking.package !== "none" ? "Edit Production" : "Configure Production"}
                  </Button>
                </CardContent>
              </Card>
            )}

            {/* Production Schedule (guest run of show). Renders only when the
                booking has a production package (own or paid add-on). */}
            <ProductionScheduleCard bookingId={booking.id} />

            {/* Financial Summary */}
            <Card className="border-l-4 border-l-green-500">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <DollarSign className="h-5 w-5 text-green-500" />
                  Payment Summary
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Base Rental</span>
                    <span>{formatMoney(Number(booking.base_rental) || 0)}</span>
                  </div>
                  {Number(booking.package_cost) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        {booking.package === "basic" ? "Basic Package" :
                         booking.package === "led" ? "LED Package" :
                         booking.package === "workshop" ? "Workshop Package" :
                         "Package"}
                      </span>
                      <span>{formatMoney(Number(booking.package_cost) || 0)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Cleaning Fee</span>
                    <span>{formatMoney(Number(booking.cleaning_fee) || 0)}</span>
                  </div>
                  {Number(booking.optional_services) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Services</span>
                      <span>{formatMoney(Number(booking.optional_services) || 0)}</span>
                    </div>
                  )}
                  {booking.bar_package && booking.bar_package !== "none" && Number(booking.bar_subtotal) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Bar Service: {booking.bar_package_label || booking.bar_package}
                        {booking.bar_guest_count ? ` (${booking.bar_guest_count} × $${Number(booking.bar_rate_per_guest).toFixed(2)})` : ''}
                      </span>
                      <span>{formatMoney(Number(booking.bar_subtotal) || 0)}</span>
                    </div>
                  )}
                  {Number(booking.bartender_cost) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        {bartenderLineLabel(
                          booking.bartender_start_time,
                          booking.bartender_end_time,
                          hoursBetween(booking.bartender_start_time, booking.bartender_end_time) > 0
                            ? Number(booking.bartender_cost) / hoursBetween(booking.bartender_start_time, booking.bartender_end_time)
                            : Number(booking.bartender_cost),
                        )}
                      </span>
                      <span>{formatMoney(Number(booking.bartender_cost) || 0)}</span>
                    </div>
                  )}
                  {Number(booking.bar_setup_cost) > 0 && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">{BAR_SETUP_LABEL}</span>
                      <span>{formatMoney(Number(booking.bar_setup_cost) || 0)}</span>
                    </div>
                  )}
                  {Number(booking.discount_amount) > 0 && (
                    <div className="flex justify-between text-green-600 dark:text-green-400">
                      <span className="text-muted-foreground">
                        Discount {booking.discount_code ? `(${booking.discount_code})` : ''}
                      </span>
                      <span>-{formatMoney(Number(booking.discount_amount) || 0)}</span>
                    </div>
                  )}
                </div>
                
                <div className="pt-3 border-t space-y-2">
                  <div className="flex justify-between text-lg font-bold">
                    <span>Total</span>
                    <span className="text-green-600">{formatMoney(Number(booking.total_amount) || 0)}</span>
                  </div>
                  {paidAddons.length > 0 && (
                    <>
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Paid add-ons</span>
                        <span className="font-medium">+{formatMoney(paidAddonsTotal)}</span>
                      </div>
                      <div className="flex justify-between text-sm font-semibold">
                        <span>Total incl. paid add-ons</span>
                        <span>{formatMoney(Number(booking.total_amount) + paidAddonsTotal)}</span>
                      </div>
                    </>
                  )}
                  {billedOutsideCheckout && (
                    <p className="text-sm text-muted-foreground rounded-md bg-muted p-2">
                      {booking.booking_origin === "internal"
                        ? "Internal booking: billed separately by invoice (see Add-on invoices below and the Invoices page). No deposit split or card fee applies here."
                        : "External booking: paid through the outside platform. No deposit split or card fee applies here."}
                    </p>
                  )}
                  {/* M-13 (86e40ach2): each payment with its processing fee,
                      and what the guest was actually charged. */}
                  {!billedOutsideCheckout && chargeRows.map((row) => (
                    <div key={row.label} className="flex justify-between text-sm">
                      <span className="text-muted-foreground">
                        {row.label}
                        {row.paidAt
                          ? row.fee > 0
                            ? ` (${formatMoney(row.base)} + ${formatMoney(row.fee)} fee)`
                            : " (no processing fee)"
                          : " — due"}
                      </span>
                      <span className={`font-medium ${row.paidAt ? "" : "text-muted-foreground"}`}>
                        {formatMoney(row.paidAt ? row.charged : row.base)}
                      </span>
                    </div>
                  ))}
                  {!billedOutsideCheckout && (
                  <div className="flex justify-between text-sm font-semibold">
                    <span>Total charged</span>
                    <span>{formatMoney(totalCharged(chargeRows))}</span>
                  </div>
                  )}
                  {!billedOutsideCheckout && amountDue(chargeRows) > 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Still due (before {PROC_PCT}% card fee)</span>
                      <span className="font-medium">{formatMoney(amountDue(chargeRows))}</span>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">Payment Status</span>
                    <Badge className={`${paymentStatusColors[booking.payment_status] || ""} flex items-center gap-1`}>
                      <CreditCard className="h-3 w-3" />
                      {booking.payment_status.replace(/_/g, " ")}
                    </Badge>
                  </div>
                  
                  {/* M-7/M-8: record money received outside Stripe (cash, Zelle, check) */}
                  {(!booking.deposit_paid_at || !booking.balance_paid_at) &&
                    booking.status !== "cancelled" &&
                    booking.lifecycle_status !== "cancelled" && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full"
                      onClick={() => setShowDepositModal(true)}
                    >
                      <CreditCard className="h-4 w-4 mr-2" />
                      Record payment (cash, Zelle, check)
                    </Button>
                  )}

                  {/* Multi-day series: one week balance, one invoice (ClickUp 1dfqjx6wgtn). */}
                  {booking.series_id && (
                    <SeriesBalanceCard
                      bookingId={booking.id}
                      seriesId={booking.series_id}
                      customerEmail={booking.email}
                    />
                  )}

                  {booking.payment_status === "deposit_paid" && !booking.series_id && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full text-blue-600 border-blue-300 hover:bg-blue-50"
                      onClick={handleSendBalancePayment}
                      disabled={sendingBalancePayment}
                    >
                      <Mail className="h-4 w-4 mr-2" />
                      {sendingBalancePayment ? "Sending..." : "Send Balance Payment Link"}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Bar Service: legacy per-guest packages only (retired 2026-12). */}
            {hasBarPackage && <BarServiceCard booking={booking} />}

            {/* Add-On Invoices */}
            <Card className="border-l-4 border-l-purple-500">
              <CardHeader className="pb-3">
                <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-lg">
                  <div className="flex items-center gap-2">
                    <FileText className="h-5 w-5 text-purple-500" />
                    Add-On Invoices
                  </div>
                  <Button
                    size="sm"
                    onClick={() => setShowAddonInvoiceDialog(true)}
                  >
                    <Plus className="h-4 w-4 mr-1" />
                    Create Invoice
                  </Button>
                </CardTitle>
              </CardHeader>
              <CardContent>
                {addonInvoices && addonInvoices.length > 0 ? (
                  <div className="space-y-3">
                    {addonInvoices.map((invoice: any) => {
                      const statusColors: Record<string, string> = {
                        pending: "bg-yellow-100 text-yellow-800",
                        paid: "bg-green-100 text-green-800",
                        expired: "bg-gray-100 text-gray-600",
                        void: "bg-gray-100 text-gray-500 line-through",
                      };

                      const invoiceItems = addonInvoiceItemLabels(invoice);
                      // Stripe Checkout links die 24h after creation. Until the
                      // hourly expiry job marks the row, never offer a dead link.
                      const linkExpired =
                        invoice.payment_status === "pending" &&
                        Date.now() - new Date(invoice.link_created_at ?? invoice.created_at).getTime() > 24 * 60 * 60 * 1000;
                      const shownStatus = linkExpired ? "expired" : invoice.payment_status;

                      return (
                        <div key={invoice.id} className="flex items-center justify-between border rounded-lg p-3">
                          <div className="space-y-1">
                            <p className="text-sm font-medium">
                              {invoiceItems.length > 0 ? invoiceItems.join(" + ") : "Add-On Invoice"}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {format(new Date(invoice.created_at), "MMM d, yyyy h:mm a")}
                            </p>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-semibold">${Number(invoice.total_amount).toFixed(2)}</span>
                            <Badge className={statusColors[shownStatus] || ""}>
                              {shownStatus === "expired" ? "link expired" : shownStatus}
                            </Badge>
                            {shownStatus === "pending" && invoice.payment_url && (
                              <a
                                href={invoice.payment_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-xs text-primary underline"
                              >
                                Payment Link
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-4">
                    No add-on invoices yet
                  </p>
                )}
              </CardContent>
            </Card>

            <BookingEditHistoryCard bookingId={booking.id} />
          </div>
        </TabsContent>

        {/* Pre-Event Checklist Tab */}
        <TabsContent value="checklist" className="space-y-4">
          {/* Confirmation Checklist - shown when pending */}
          {booking.lifecycle_status === "pending" && (
            <Card className="border-2 border-yellow-200 bg-yellow-50/50">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-yellow-800">
                  <CheckCircle className="h-5 w-5" />
                  📋 Confirmation Checklist
                </CardTitle>
                <p className="text-sm text-yellow-700">
                  Complete all items below to confirm this booking
                </p>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-4">
                  <div className="flex items-center space-x-3 p-3 rounded-lg bg-background border hover:bg-accent/50 transition-colors">
                    <Checkbox
                      id="schedule"
                      checked={scheduleAvailability}
                      onCheckedChange={(checked) =>
                        handleConfirmationCheck("schedule", checked as boolean)
                      }
                      className="h-5 w-5"
                    />
                    <label htmlFor="schedule" className="flex-1 cursor-pointer">
                      <span className="font-medium">Schedule Availability</span>
                      <p className="text-sm text-muted-foreground">Venue is available on the requested date</p>
                    </label>
                  </div>
                  <div className="flex items-center space-x-3 p-3 rounded-lg bg-background border hover:bg-accent/50 transition-colors">
                    <Checkbox
                      id="staffing"
                      checked={staffingAvailability}
                      onCheckedChange={(checked) =>
                        handleConfirmationCheck("staffing", checked as boolean)
                      }
                      className="h-5 w-5"
                    />
                    <label htmlFor="staffing" className="flex-1 cursor-pointer">
                      <span className="font-medium">Staffing Availability</span>
                      <p className="text-sm text-muted-foreground">Staff can be assigned for this event</p>
                    </label>
                  </div>
                  <div className="flex items-center space-x-3 p-3 rounded-lg bg-background border hover:bg-accent/50 transition-colors">
                    <Checkbox
                      id="conflicts"
                      checked={eventTypeConflicts}
                      onCheckedChange={(checked) =>
                        handleConfirmationCheck("conflicts", checked as boolean)
                      }
                      className="h-5 w-5"
                    />
                    <label htmlFor="conflicts" className="flex-1 cursor-pointer">
                      <span className="font-medium">No Event Conflicts</span>
                      <p className="text-sm text-muted-foreground">No scheduling conflicts with other events</p>
                    </label>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Post-Event Close - shown when post_event */}
          {booking.lifecycle_status === "post_event" && (
            <Card className="border-2 border-purple-200 bg-purple-50/50">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-purple-800">
                  <Star className="h-5 w-5" />
                  🎉 Close Booking
                </CardTitle>
                <p className="text-sm text-purple-700">
                  Event is complete. Confirm review received to close this booking.
                </p>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center space-x-3 p-3 rounded-lg bg-background border hover:bg-accent/50 transition-colors">
                  <Checkbox
                    id="reviewReceived"
                    checked={reviewReceived}
                    onCheckedChange={(checked) =>
                      handleReviewReceivedCheck(checked as boolean)
                    }
                    className="h-5 w-5"
                  />
                  <label htmlFor="reviewReceived" className="flex-1 cursor-pointer">
                    <span className="font-medium">Guest review has been received</span>
                    <p className="text-sm text-muted-foreground">Check this to close the booking</p>
                  </label>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Pre-Event Ready Status (lifecycle truth + unmet requirements) */}
          <PreEventReadinessCard
            lifecycleStatus={booking.lifecycle_status}
            readiness={readiness}
            onMarkChecklistComplete={handleMarkPreEventReady}
            marking={updateBooking.isPending}
          />
        </TabsContent>

        {/* Staff Assignments Tab */}
        <TabsContent value="staff">
          <BookingStaffingCard bookingId={booking.id} />
          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="h-5 w-5" />
                  👥 Staff Assignments
                </div>
                <Button variant="outline" size="sm" onClick={() => setEventHoursOpen(true)}>
                  Edit event schedule
                </Button>
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Assign staff members to this event
              </p>
            </CardHeader>
            <CardContent className="space-y-6">
              {assignments?.length === 0 ? (
                <div className="text-center py-8 bg-muted/30 rounded-lg">
                  <Users className="h-12 w-12 text-muted-foreground mx-auto mb-3" />
                  <p className="text-muted-foreground font-medium">No staff assigned yet</p>
                  <p className="text-sm text-muted-foreground">Use the form below to assign staff</p>
                </div>
              ) : (
                <Table className="table-stack">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Staff Member</TableHead>
                      <TableHead>Staff Role</TableHead>
                      <TableHead>Assignment</TableHead>
                      <TableHead>Response</TableHead>
                      <TableHead>Working Hours</TableHead>
                      <TableHead>Cleaning Details</TableHead>
                      <TableHead className="w-[50px]"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {assignments?.map((assignment) => {
                      const h = getAssignmentHours({
                        scheduledStartTime: assignment.scheduled_start_time ?? null,
                        scheduledEndTime: assignment.scheduled_end_time ?? null,
                        assignmentRole: assignment.assignment_role,
                        packageName: assignment.booking?.package ?? null,
                        packageStartTime: assignment.booking?.package_start_time ?? null,
                        packageEndTime: assignment.booking?.package_end_time ?? null,
                        bookingStartTime: assignment.booking?.start_time ?? null,
                        bookingEndTime: assignment.booking?.end_time ?? null,
                      });

                      return (
                        <TableRow key={assignment.id} className={h.source === "package" ? "bg-purple-50 dark:bg-purple-950/20" : ""}>
                          <TableCell data-label="Staff Member" className="font-medium">{assignment.staff_member?.full_name}</TableCell>
                          <TableCell data-label="Staff Role">
                            <Badge variant="secondary">{assignment.staff_member?.role}</Badge>
                          </TableCell>
                          <TableCell data-label="Assignment">
                            <Badge variant="outline">{assignmentRoleLabel(assignment.assignment_role, assignment.assignment_type)}</Badge>
                          </TableCell>
                          <TableCell data-label="Response">
                            {assignment.response_status === "accepted" ? (
                              <Badge className="bg-green-100 text-green-800 border-green-300 dark:bg-green-950/40 dark:text-green-400 dark:border-green-700">✓ Accepted</Badge>
                            ) : assignment.response_status === "rejected" ? (
                              <div className="flex flex-col gap-1">
                                <Badge className="bg-red-100 text-red-800 border-red-300 dark:bg-red-950/40 dark:text-red-400 dark:border-red-700 w-fit">✗ Rejected</Badge>
                                {assignment.auto_rejected && (
                                  <span className="text-xs text-muted-foreground">auto (no response)</span>
                                )}
                                {assignment.status !== "cancelled" && (
                                  <Button
                                    variant="link"
                                    size="sm"
                                    className="h-auto p-0 text-xs justify-start"
                                    disabled={recordingResponseId === assignment.id}
                                    onClick={() => recordStaffResponse(assignment.id, assignment.staff_member?.full_name ?? "Staff", "accepted")}
                                  >
                                    Record acceptance
                                  </Button>
                                )}
                              </div>
                            ) : (
                              <div className="flex flex-col gap-1">
                                <Badge className="bg-yellow-100 text-yellow-800 border-yellow-300 dark:bg-yellow-950/40 dark:text-yellow-400 dark:border-yellow-700 w-fit">Pending</Badge>
                                {assignment.status !== "cancelled" && (
                                  <div className="flex gap-2">
                                    <Button
                                      variant="link"
                                      size="sm"
                                      className="h-auto p-0 text-xs"
                                      disabled={recordingResponseId === assignment.id}
                                      onClick={() => recordStaffResponse(assignment.id, assignment.staff_member?.full_name ?? "Staff", "accepted")}
                                      title="Staff confirmed by phone or text"
                                    >
                                      Record acceptance
                                    </Button>
                                    <Button
                                      variant="link"
                                      size="sm"
                                      className="h-auto p-0 text-xs text-destructive"
                                      disabled={recordingResponseId === assignment.id}
                                      onClick={() => recordStaffResponse(assignment.id, assignment.staff_member?.full_name ?? "Staff", "rejected")}
                                    >
                                      Declined
                                    </Button>
                                  </div>
                                )}
                              </div>
                            )}
                          </TableCell>
                          <TableCell data-label="Working Hours">
                            <div className="flex items-center gap-2">
                              {h.source === "package" ? (
                                <Badge className="bg-purple-600 text-white flex items-center gap-1 w-fit">
                                  <span>🎬</span>
                                  <span>{h.start?.slice(0, 5)} - {h.end?.slice(0, 5)}</span>
                                </Badge>
                              ) : (
                                <span className="text-sm text-muted-foreground">
                                  {h.start?.slice(0, 5)} - {h.end?.slice(0, 5)}
                                </span>
                              )}
                              {h.source === "override" && (
                                <Badge variant="outline" className="text-xs">custom</Badge>
                              )}
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6"
                                onClick={() => setEditingAssignment(assignment)}
                                title="Edit hours"
                              >
                                <Pencil className="h-3 w-3" />
                              </Button>
                            </div>
                          </TableCell>
                          <TableCell data-label="Cleaning Details">
                            {assignment.staff_member?.role === 'Assistant' && assignment.tasks && assignment.tasks.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {(assignment.tasks as Array<{ id: string; name: string; completed: boolean }>).map((task) => (
                                  <Badge key={task.id} className="text-xs bg-orange-100 text-orange-800 border-orange-300 dark:bg-orange-950/40 dark:text-orange-400 dark:border-orange-700">
                                    📋 {task.name}
                                  </Badge>
                                ))}
                              </div>
                            ) : assignment.cleaning_type ? (
                              <div className="flex flex-col gap-1">
                                <Badge variant="secondary" className="w-fit">
                                  {assignment.cleaning_type === 'touch_up' ? 'Touch-Up ($40)' :
                                   assignment.cleaning_type === 'regular' ? 'Regular ($80)' :
                                   assignment.cleaning_type === 'deep' ? 'Deep ($150)' : '-'}
                                </Badge>
                                {Number(assignment.celebration_surcharge) > 0 && (
                                  <Badge variant="outline" className="text-xs w-fit">
                                    +${assignment.celebration_surcharge} celebration
                                  </Badge>
                                )}
                              </div>
                            ) : <span className="text-muted-foreground">-</span>}
                          </TableCell>
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleDeleteAssignment(assignment.id)}
                              className="hover:bg-destructive/10"
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}

              {/* Add Assignment Form */}
              <div className="pt-4 border-t">
                <p className="text-sm font-medium mb-3">Add New Assignment</p>
                {(() => {
                  const isCustodialRole = newAssignmentRole === ASSIGNMENT_ROLE_VALUE.cleaning;
                  const isAssistantRole = newAssignmentRole === ASSIGNMENT_ROLE_VALUE.assistant;
                  const bartenderViaBarCard = newAssignmentRole === ASSIGNMENT_ROLE_VALUE.bartender && hasBarPackage;
                  
                  return (
                    <div className="space-y-4">
                      {/* Fila 1: Staff + Role */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <CheckField check={assignmentCheck} name="assignment-staff">
                          <Select
                            value={newAssignmentStaff}
                            onValueChange={(staffId) => {
                              setNewAssignmentStaff(staffId);
                              // Default the role to the person's staff type (a Bar Vendor gets
                              // Bartender), unless the admin already picked a role by hand.
                              if (!roleChosenByHand) {
                                const picked = staffMembers?.find((s) => s.id === staffId);
                                setNewAssignmentRole(defaultAssignmentRoleFor(picked?.role));
                              }
                            }}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Select staff member" />
                            </SelectTrigger>
                            <SelectContent>
                              {staffMembers?.map((staff) => (
                                <SelectItem key={staff.id} value={staff.id}>
                                  <div className="flex items-center justify-between w-full">
                                    <span>{staff.full_name} ({staff.role})</span>
                                    {staff.email ? (
                                      <Mail className="h-3 w-3 text-green-500 ml-2" />
                                    ) : (
                                      <Mail className="h-3 w-3 text-gray-300 ml-2" />
                                    )}
                                  </div>
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </CheckField>
                        <CheckField check={assignmentCheck} name="assignment-role">
                          <Select
                            value={newAssignmentRole}
                            onValueChange={(role) => {
                              setNewAssignmentRole(role);
                              setRoleChosenByHand(true);
                            }}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Assignment role" />
                            </SelectTrigger>
                            <SelectContent>
                              {ASSIGNMENT_ROLE_OPTIONS.map((role) => (
                                <SelectItem key={role.key} value={role.value}>
                                  {role.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </CheckField>
                      </div>

                      {bartenderViaBarCard && (
                        <p className="text-sm text-amber-700 dark:text-amber-400">
                          This booking has bar service: assign the bartender in the Bar Service card (Review tab).
                        </p>
                      )}

                      {/* Panel de tareas — solo para Assistant */}
                      {isAssistantRole && (
                        <div className="rounded-lg border border-orange-200 bg-orange-50 dark:bg-orange-950/20 dark:border-orange-800 p-4 space-y-3">
                          <p className="text-sm font-semibold text-orange-700 dark:text-orange-400 flex items-center gap-2">
                            📋 Tasks for this Assignment
                          </p>
                          <div className="space-y-2">
                            {assistantTasks.map((task) => (
                              <div key={task.id} className="flex items-center justify-between bg-white dark:bg-orange-950/40 rounded-md px-3 py-2 border border-orange-100 dark:border-orange-800">
                                <span className="text-sm">{task.name}</span>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-6 w-6 text-destructive hover:bg-destructive/10"
                                  onClick={() => setAssistantTasks(prev => prev.filter(t => t.id !== task.id))}
                                  disabled={assistantTasks.length === 1}
                                >
                                  <Trash2 className="h-3 w-3" />
                                </Button>
                              </div>
                            ))}
                          </div>
                          <div className="flex gap-2">
                            <CheckField check={assistantTaskCheck} name="assistant-task" className="flex-1">
                              <Input
                                placeholder="New task name..."
                                value={newTaskName}
                                onChange={(e) => setNewTaskName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    if (!assistantTaskCheck.run()) return;
                                    setAssistantTasks(prev => [...prev, { id: crypto.randomUUID(), name: newTaskName.trim(), completed: false }]);
                                    setNewTaskName("");
                                    assistantTaskCheck.reset();
                                  }
                                }}
                                className="bg-white dark:bg-background"
                              />
                            </CheckField>
                            <Button
                              variant="outline"
                              size="sm"
                              className="shrink-0 border-orange-300 text-orange-700 hover:bg-orange-100 dark:border-orange-700 dark:text-orange-400"
                              onClick={() => {
                                if (!assistantTaskCheck.run()) return;
                                setAssistantTasks(prev => [...prev, { id: crypto.randomUUID(), name: newTaskName.trim(), completed: false }]);
                                setNewTaskName("");
                                assistantTaskCheck.reset();
                              }}
                            >
                              <Plus className="h-4 w-4 mr-1" />
                              Add Task
                            </Button>
                          </div>
                          <div className="flex justify-end pt-1">
                            <div>
                              <CheckSummary check={assignmentCheck} />
                              <Button onClick={handleAddAssignment} disabled={createAssignment.isPending} className="bg-orange-600 hover:bg-orange-700 text-white">
                                <Plus className="h-4 w-4 mr-2" />
                                Add Staff
                              </Button>
                            </div>
                          </div>
                          <div className="bg-muted/50 p-3 rounded-lg border">
                            <div className="flex items-center justify-between">
                              <span className="text-sm font-medium">Estimated Payroll:</span>
                              <span className="text-2xl font-bold">${ASSISTANT_PAYROLL_RATE}.00</span>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Fila 2: Cleaning Type + Celebration + Button (solo si Custodial) */}
                      {isCustodialRole && (
                        <>
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <CheckField check={assignmentCheck} name="cleaning-type" className="space-y-2">
                              <Label htmlFor="cleaning-type">Cleaning Type *</Label>
                              <Select value={newAssignmentCleaningType} onValueChange={setNewAssignmentCleaningType}>
                                <SelectTrigger id="cleaning-type">
                                  <SelectValue placeholder="Select cleaning type" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="touch_up">Touch-Up Cleaning: $40</SelectItem>
                                  <SelectItem value="regular">Regular Cleaning: $80</SelectItem>
                                  <SelectItem value="deep">Deep Cleaning: $150</SelectItem>
                                </SelectContent>
                              </Select>
                            </CheckField>
                            
                            <div className="space-y-2">
                              <Label>&nbsp;</Label>
                              <div className="flex flex-col gap-2">
                                <div className="flex items-center space-x-2">
                                  <Checkbox 
                                    id="celebration" 
                                    checked={hasCelebrationSurcharge}
                                    onCheckedChange={(checked) => {
                                      setHasCelebrationSurcharge(checked === true);
                                      if (!checked) setCelebrationSurchargeAmount("");
                                    }}
                                  />
                                  <Label htmlFor="celebration">Add Celebration Surcharge</Label>
                                </div>
                                {hasCelebrationSurcharge && (
                                  <CheckField check={assignmentCheck} name="celebration-surcharge">
                                    <Input
                                      type="number"
                                      min="20"
                                      max="70"
                                      step="5"
                                      placeholder="$20-$70"
                                      value={celebrationSurchargeAmount}
                                      onChange={(e) => setCelebrationSurchargeAmount(e.target.value)}
                                    />
                                  </CheckField>
                                )}
                              </div>
                            </div>
                            
                            <div className="space-y-2">
                              <Label>&nbsp;</Label>
                              <CheckSummary check={assignmentCheck} />
                              <Button onClick={handleAddAssignment} disabled={createAssignment.isPending} className="w-full">
                                <Plus className="h-4 w-4 mr-2" />
                                Add Staff
                              </Button>
                            </div>
                          </div>
                          
                          {/* Preview de Payroll */}
                          {newAssignmentCleaningType && (
                            <div className="bg-muted/50 p-3 rounded-lg border">
                              <div className="flex items-center justify-between">
                                <span className="text-sm font-medium">Estimated Payroll:</span>
                                <span className="text-2xl font-bold">
                                  ${calculatePayrollPreview().toFixed(2)}
                                </span>
                              </div>
                            </div>
                          )}
                        </>
                      )}

                      {/* Neither Cleaning nor Assistant: button only */}
                      {!isCustodialRole && !isAssistantRole && (
                        <div className="flex justify-end">
                          <div>
                            <CheckSummary check={assignmentCheck} />
                            <Button onClick={handleAddAssignment} disabled={createAssignment.isPending || bartenderViaBarCard}>
                              <Plus className="h-4 w-4 mr-2" />
                              Add Staff
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Reports Tab */}
        <TabsContent value="reports" className="space-y-4">
          {/* GHL Sync Status */}
          <Card className="border-l-4 border-l-orange-500">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Clock className="h-5 w-5 text-orange-500" />
                  Report Sync Status
                </div>
                <Button 
                  variant="outline" 
                  size="sm"
                  onClick={handleForceSyncHostReport}
                  className="text-xs"
                >
                  Force Sync
                </Button>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-4">
                <div>
                  <p className="text-xs text-muted-foreground uppercase tracking-wide">Guest Report</p>
                  <Badge 
                    variant={hostReport ? "default" : "secondary"}
                    className="mt-1"
                  >
                    {hostReport ? (hostReport.status === 'approved' ? 'Approved' : hostReport.status === 'rejected' ? 'Rejected' : 'Submitted') : 'Pending'}
                  </Badge>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground uppercase tracking-wide">Cleaning Report</p>
                  <Badge 
                    variant={cleaningReport?.status === 'completed' ? "default" : "secondary"}
                    className="mt-1"
                  >
                    {cleaningReport?.status === 'completed' ? 'Completed' : 'Pending'}
                  </Badge>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground uppercase tracking-wide">Lifecycle</p>
                  <Badge variant="outline" className="mt-1">
                    {lifecycleLabels[booking.lifecycle_status] || lifecycleLabel(booking.lifecycle_status)}
                  </Badge>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Guest Report Section */}
          <Card>
            <CardHeader 
              className="cursor-pointer hover:bg-accent/30 transition-colors rounded-t-lg"
              onClick={() => hostReport && setIsGuestReportExpanded(!isGuestReportExpanded)}
            >
              <CardTitle className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText className="h-5 w-5" />
                  Guest Post-Event Report
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={hostReport ? "default" : "secondary"}>
                    {hostReport ? (hostReport.status === 'approved' ? 'Approved' : hostReport.status === 'rejected' ? 'Rejected' : 'Submitted') : 'Pending'}
                  </Badge>
                  {hostReport && (
                    isGuestReportExpanded 
                      ? <ChevronUp className="h-5 w-5 text-muted-foreground" /> 
                      : <ChevronDown className="h-5 w-5 text-muted-foreground" />
                  )}
                </div>
              </CardTitle>
              {hostReport && !isGuestReportExpanded && (
                <p className="text-sm text-muted-foreground mt-1">
                  Submitted {format(new Date(hostReport.submitted_at), "MM/dd/yyyy h:mm a")}
                  {hostReport.guest_name ? ` by ${hostReport.guest_name}` : ''}
                  {hostReport.has_issue ? '. Issue reported' : ''}
                </p>
              )}
            </CardHeader>
            {!hostReport ? (
              <CardContent>
                <div className="text-center py-8 bg-muted/30 rounded-lg">
                  <FileText className="h-12 w-12 text-muted-foreground mx-auto mb-3" />
                  <p className="text-muted-foreground font-medium">No report submitted yet</p>
                  <p className="text-sm text-muted-foreground">The guest will submit this after their event</p>
                </div>
              </CardContent>
            ) : isGuestReportExpanded && (
              <CardContent>
                <div className="space-y-6">
                  {/* Status and Timing */}
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">Status</label>
                      <Select
                        value={hostReport.status}
                        onValueChange={(value) =>
                          updateHostReport.mutate({
                            id: hostReport.id,
                            bookingId: id!,
                            updates: {
                              status: value,
                              reviewed_at: new Date().toISOString(),
                            },
                          })
                        }
                      >
                        <SelectTrigger className="mt-1">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="submitted">Submitted</SelectItem>
                          <SelectItem value="approved">Approved</SelectItem>
                          <SelectItem value="rejected">Rejected</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">Submitted</label>
                      <p className="mt-2 font-medium">{format(new Date(hostReport.submitted_at), "MM/dd/yyyy h:mm a")}</p>
                    </div>
                    {hostReport.reviewed_at && (
                      <div>
                        <label className="text-sm font-medium text-muted-foreground">Reviewed</label>
                        <p className="mt-2">{format(new Date(hostReport.reviewed_at), "MM/dd/yyyy h:mm a")}</p>
                      </div>
                    )}
                  </div>

                  {/* Guest Info */}
                  {(hostReport.guest_name || hostReport.guest_email || hostReport.guest_phone) && (
                    <div className="border-t pt-4">
                      <label className="text-sm font-medium text-muted-foreground mb-3 block">Guest Information</label>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {hostReport.guest_name && (
                          <div className="flex items-center gap-2">
                            <User className="h-4 w-4 text-muted-foreground" />
                            <span>{hostReport.guest_name}</span>
                          </div>
                        )}
                        {hostReport.guest_email && (
                          <div className="flex items-center gap-2">
                            <Mail className="h-4 w-4 text-muted-foreground" />
                            <span>{hostReport.guest_email}</span>
                          </div>
                        )}
                        {hostReport.guest_phone && (
                          <div className="flex items-center gap-2">
                            <Phone className="h-4 w-4 text-muted-foreground" />
                            <span>{hostReport.guest_phone}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Confirmation Checklist */}
                  <div className="border-t pt-4">
                    <label className="text-sm font-medium text-muted-foreground mb-3 block">Guest Confirmations</label>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <div className={`flex items-center gap-2 p-2 rounded ${hostReport.guest_confirm_area_clean ? 'bg-green-100' : 'bg-muted'}`}>
                        <div className={`w-4 h-4 rounded-full flex-shrink-0 ${hostReport.guest_confirm_area_clean ? 'bg-green-500' : 'bg-muted-foreground/30'}`} />
                        <span className="text-sm">Area Clean</span>
                      </div>
                      <div className={`flex items-center gap-2 p-2 rounded ${hostReport.guest_confirm_trash_bagged ? 'bg-green-100' : 'bg-muted'}`}>
                        <div className={`w-4 h-4 rounded-full flex-shrink-0 ${hostReport.guest_confirm_trash_bagged ? 'bg-green-500' : 'bg-muted-foreground/30'}`} />
                        <span className="text-sm">Trash Bagged</span>
                      </div>
                      <div className={`flex items-center gap-2 p-2 rounded ${hostReport.guest_confirm_bathrooms_ok ? 'bg-green-100' : 'bg-muted'}`}>
                        <div className={`w-4 h-4 rounded-full flex-shrink-0 ${hostReport.guest_confirm_bathrooms_ok ? 'bg-green-500' : 'bg-muted-foreground/30'}`} />
                        <span className="text-sm">Bathrooms OK</span>
                      </div>
                      <div className={`flex items-center gap-2 p-2 rounded ${hostReport.guest_confirm_door_closed ? 'bg-green-100' : 'bg-muted'}`}>
                        <div className={`w-4 h-4 rounded-full flex-shrink-0 ${hostReport.guest_confirm_door_closed ? 'bg-green-500' : 'bg-muted-foreground/30'}`} />
                        <span className="text-sm">Door Closed</span>
                      </div>
                    </div>
                  </div>

                  {/* Photos the guest uploaded with the report */}
                  <GuestReportPhotos attachments={attachments} />

                  {/* Issues */}
                  {hostReport.has_issue && (
                    <div className="border-t pt-4">
                      <label className="text-sm font-medium text-destructive mb-2 block">Issue Reported</label>
                      <p className="text-sm bg-destructive/10 p-3 rounded-lg border border-destructive/20">
                        {hostReport.issue_description || "No description provided"}
                      </p>
                    </div>
                  )}

                  {/* Notes */}
                  {hostReport.notes && (
                    <div className="border-t pt-4">
                      <label className="text-sm font-medium text-muted-foreground">Additional Notes</label>
                      <p className="mt-1 bg-muted/50 p-3 rounded">{hostReport.notes}</p>
                    </div>
                  )}
                </div>
              </CardContent>
            )}
          </Card>

          {/* Cleaning Report Section */}
          <Card>
            <CardHeader 
              className="cursor-pointer hover:bg-accent/30 transition-colors rounded-t-lg"
              onClick={() => cleaningReport && setIsCleaningReportExpanded(!isCleaningReportExpanded)}
            >
              <CardTitle className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle className="h-5 w-5" />
                  Cleaning Report
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={cleaningReport?.status === 'completed' ? "default" : "secondary"}>
                    {cleaningReport?.status === 'completed' ? 'Completed' : 'Pending'}
                  </Badge>
                  {cleaningReport && (
                    isCleaningReportExpanded 
                      ? <ChevronUp className="h-5 w-5 text-muted-foreground" /> 
                      : <ChevronDown className="h-5 w-5 text-muted-foreground" />
                  )}
                </div>
              </CardTitle>
              {cleaningReport && !isCleaningReportExpanded && (
                <p className="text-sm text-muted-foreground mt-1">
                  {cleaningReport.cleaner_name ? `By ${cleaningReport.cleaner_name}` : 'Cleaner not specified'}
                  {cleaningReport.completed_at ? `. Completed ${format(new Date(cleaningReport.completed_at), "MM/dd/yyyy h:mm a")}` : ''}
                  {cleaningReport.clean_issues_notes ? '. Maintenance issues reported' : ''}
                </p>
              )}
            </CardHeader>
            {!cleaningReport ? (
              <CardContent>
                <div className="text-center py-8 bg-muted/30 rounded-lg">
                  <CheckCircle className="h-12 w-12 text-muted-foreground mx-auto mb-3" />
                  <p className="text-muted-foreground font-medium">No cleaning report submitted yet</p>
                  <p className="text-sm text-muted-foreground">The custodial staff will submit this after the event</p>
                </div>
              </CardContent>
            ) : isCleaningReportExpanded && (
              <CardContent>
                <div className="space-y-6">
                  {/* Cleaner Info & Status */}
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">Cleaner</label>
                      <p className="mt-1 font-medium">{cleaningReport.cleaner_name || 'Not specified'}</p>
                    </div>
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">Status</label>
                      <div className="mt-1">
                        <Badge variant={cleaningReport.status === 'completed' ? "default" : "secondary"}>
                          {cleaningReport.status === 'completed' ? 'Completed' : cleaningReport.status}
                        </Badge>
                      </div>
                    </div>
                    {cleaningReport.completed_at && (
                      <div>
                        <label className="text-sm font-medium text-muted-foreground">Completed</label>
                        <p className="mt-1">{format(new Date(cleaningReport.completed_at), "MM/dd/yyyy h:mm a")}</p>
                      </div>
                    )}
                  </div>

                  {/* Cleaning Checklist */}
                  <div className="border-t pt-4">
                    <label className="text-sm font-medium text-muted-foreground mb-3 block">Cleaning Checklist</label>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                      {[
                        { key: 'clean_check_floors', label: 'Floors Swept/Mopped' },
                        { key: 'clean_check_bathrooms', label: 'Bathrooms Cleaned' },
                        { key: 'clean_check_kitchen', label: 'Kitchen Cleaned' },
                        { key: 'clean_check_trash_removed', label: 'Trash Removed' },
                        { key: 'clean_check_equipment_stored', label: 'Equipment Stored' },
                        { key: 'clean_check_tables_chairs_positioned', label: 'Tables/Chairs Positioned' },
                        { key: 'clean_check_lights_off', label: 'Lights Off' },
                        { key: 'clean_check_office_door_closed', label: 'Office Door Closed' },
                        { key: 'clean_check_door_locked', label: 'Front Door Locked' },
                        { key: 'clean_check_deep_cleaning_done', label: 'Deep Cleaning' },
                      ].map(({ key, label }) => (
                        <div key={key} className={`flex items-center gap-2 p-2 rounded ${(cleaningReport as any)[key] ? 'bg-green-100' : 'bg-muted'}`}>
                          <div className={`w-4 h-4 rounded-full flex-shrink-0 ${(cleaningReport as any)[key] ? 'bg-green-500' : 'bg-muted-foreground/30'}`} />
                          <span className="text-sm">{label}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Maintenance Issues */}
                  {cleaningReport.clean_issues_notes && (
                    <div className="border-t pt-4">
                      <label className="text-sm font-medium text-destructive mb-2 block">Maintenance Issues</label>
                      <p className="text-sm bg-destructive/10 p-3 rounded-lg border border-destructive/20">
                        {cleaningReport.clean_issues_notes}
                      </p>
                    </div>
                  )}
                </div>
              </CardContent>
            )}
          </Card>
        </TabsContent>

        {/* Driver's License Tab */}
        <TabsContent value="license" className="space-y-4">
          <DriverLicenseTab booking={booking} />
        </TabsContent>

      </Tabs>

      {/* Manual Deposit Override Modal */}
      <RecordPaymentDialog
        open={showDepositModal}
        onOpenChange={setShowDepositModal}
        booking={booking}
        onRecorded={() => {
          // Payment status feeds readiness, lifecycle, revenue and lists:
          // refresh everything, as the old full-page reload did.
          queryClient.invalidateQueries();
        }}
      />

      {/* Reschedule Booking Dialog */}
      <Dialog
        open={rescheduleOpen}
        onOpenChange={(open) => {
          if (open) rescheduleCheck.reset();
          clearRescheduleBlocks();
          setRescheduleOpen(open);
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Reschedule Booking</DialogTitle>
            <DialogDescription>
              Change the date and time for this booking. All reminders and notifications will be updated automatically.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6">
            {/* Read-only booking type badge */}
            <div>
              <Label className="text-sm font-medium mb-2 block">Booking Type</Label>
              <Badge 
                variant="outline" 
                className={booking.booking_type === 'daily' ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-green-50 text-green-700 border-green-200'}
              >
                {booking.booking_type === 'daily' ? '📅 Full Day Rental' : '⏰ Hourly Rental'}
              </Badge>
              <p className="text-xs text-muted-foreground mt-1">
                Booking type cannot be changed
              </p>
            </div>

            {/* Current booking info */}
            <div className="bg-muted/50 p-4 rounded-lg">
              <Label className="text-sm font-medium">Current Booking</Label>
              <div className="text-sm text-muted-foreground mt-2 space-y-1">
                <div>{format(parseISO(booking.event_date + "T00:00:00"), "MM/dd/yyyy")}</div>
                {booking.booking_type === "hourly" && booking.start_time && (
                  <div>Time: {booking.start_time} - {booking.end_time}</div>
                )}
                {booking.booking_type === "daily" && booking.start_time && booking.end_time && (
                  <div className="text-xs">Event window: {booking.start_time} - {booking.end_time}</div>
                )}
              </div>
            </div>

            {/* New date picker */}
            <CheckField check={rescheduleCheck} name="reschedule-date">
              <Label className="text-sm font-medium mb-2 block">New Date *</Label>
              <CalendarComponent
                mode="single"
                selected={rescheduleData.date ? parseISO(rescheduleData.date + "T00:00:00") : undefined}
                onSelect={(date) =>
                  date &&
                  setRescheduleData((prev) => ({
                    ...prev,
                    date: format(date, "yyyy-MM-dd"),
                  }))
                }
                disabled={(date) => isBefore(date, new Date())}
                className="rounded-md border"
              />
            </CheckField>

            {/* Time inputs - different for hourly vs daily */}
            {booking.booking_type === "hourly" && (
              <div className="grid grid-cols-2 gap-4">
                <CheckField check={rescheduleCheck} name="reschedule-start">
                  <Label htmlFor="start-time" className="text-sm font-medium">
                    Start Time *
                  </Label>
                  <Input
                    id="start-time"
                    type="time"
                    value={rescheduleData.start_time}
                    onChange={(e) =>
                      setRescheduleData((prev) => ({
                        ...prev,
                        start_time: e.target.value,
                      }))
                    }
                    className="mt-1"
                    required
                  />
                </CheckField>
                <CheckField check={rescheduleCheck} name="reschedule-end">
                  <Label htmlFor="end-time" className="text-sm font-medium">
                    End Time *
                  </Label>
                  <Input
                    id="end-time"
                    type="time"
                    value={rescheduleData.end_time}
                    onChange={(e) =>
                      setRescheduleData((prev) => ({
                        ...prev,
                        end_time: e.target.value,
                      }))
                    }
                    className="mt-1"
                    required
                  />
                </CheckField>
              </div>
            )}

            {booking.booking_type === "daily" && (
              <div className="space-y-3">
                <div>
                  <Label className="text-sm font-medium">Event Window (Optional)</Label>
                  <p className="text-xs text-muted-foreground mt-1">
                    Daily bookings reserve the entire day. This time window is only for planning and staff notes.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <CheckField check={rescheduleCheck} name="reschedule-start">
                    <Label htmlFor="start-time-daily" className="text-sm font-medium">
                      Event Start Time
                    </Label>
                    <Input
                      id="start-time-daily"
                      type="time"
                      value={rescheduleData.start_time}
                      onChange={(e) =>
                        setRescheduleData((prev) => ({
                          ...prev,
                          start_time: e.target.value,
                        }))
                      }
                      className="mt-1"
                    />
                  </CheckField>
                  <CheckField check={rescheduleCheck} name="reschedule-end">
                    <Label htmlFor="end-time-daily" className="text-sm font-medium">
                      Event End Time
                    </Label>
                    <Input
                      id="end-time-daily"
                      type="time"
                      value={rescheduleData.end_time}
                      onChange={(e) =>
                        setRescheduleData((prev) => ({
                          ...prev,
                          end_time: e.target.value,
                        }))
                      }
                      className="mt-1"
                    />
                  </CheckField>
                </div>
              </div>
            )}

            {/* Reason */}
            <div>
              <Label htmlFor="reason" className="text-sm font-medium">
                Reason for Reschedule (Optional)
              </Label>
              <Textarea
                id="reason"
                value={rescheduleData.reason}
                onChange={(e) =>
                  setRescheduleData((prev) => ({
                    ...prev,
                    reason: e.target.value,
                  }))
                }
                placeholder="e.g., Client requested date change"
                className="mt-1"
                rows={2}
              />
            </div>

            {rescheduleBlocks.length > 0 && (
              <div className="rounded-md border border-destructive/50 p-4 space-y-3" role="alert">
                <p className="text-sm font-medium">This date is blocked by:</p>
                {rescheduleBlocks.map((b) =>
                  isReleasableLeaseBlock(b) ? (
                    <label key={b.id} className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={releaseIds.includes(b.id)}
                        disabled={rescheduleLoading}
                        onChange={(e) =>
                          setReleaseIds((ids) =>
                            e.target.checked ? [...ids, b.id] : ids.filter((id) => id !== b.id),
                          )
                        }
                      />
                      <span>Free {blockLabel(b)}</span>
                    </label>
                  ) : (
                    <p key={b.id} className="text-sm">
                      {blockLabel(b)}: remove it{" "}
                      {b.lease_tenant_id ? "in Leases, Requests" : "on the availability calendar"} first.
                    </p>
                  ),
                )}
                <p className="text-xs text-muted-foreground">
                  Cancelling a lease night in Google Calendar does not free it here. Tick only hours the lessee agreed
                  to give up, then save. To give them back later, move this booking off the date first, then cancel the
                  release in Leases, Requests (that emails the lessee).
                </p>
              </div>
            )}

          </div>

          <DialogFooter className="mt-6">
            <Button
              variant="outline"
              onClick={() => setRescheduleOpen(false)}
              disabled={rescheduleLoading}
            >
              Cancel
            </Button>
            <CheckSummary check={rescheduleCheck} className="w-full" />
            <Button
              onClick={handleReschedule}
              disabled={rescheduleLoading}
            >
              {rescheduleLoading
                ? "Rescheduling..."
                : releaseIds.length > 0
                  ? "Free lease hours and reschedule"
                  : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancel Booking Dialog */}
      <Dialog open={!!correction} onOpenChange={(open) => !open && setCorrection(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Correct status</DialogTitle>
            <DialogDescription>
              Moving from {booking.lifecycle_status?.replace(/_/g, " ")} to {correction?.to.replace(/_/g, " ")} is outside the
              normal flow. Use this only to fix a mistake; the reason is saved in the booking history.
            </DialogDescription>
          </DialogHeader>
          <CheckField check={correctionCheck} name="correction-reason">
            <Textarea
              value={correction?.reason ?? ""}
              onChange={(e) => setCorrection((c) => (c ? { ...c, reason: e.target.value } : c))}
              placeholder="Why is the status being corrected?"
            />
          </CheckField>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCorrection(null)}>
              Cancel
            </Button>
            <Button onClick={submitCorrection}>Correct status</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showCancelDialog} onOpenChange={setShowCancelDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-5 w-5" />
              Cancel Booking?
            </DialogTitle>
            <DialogDescription className="space-y-3 pt-2">
              <div className="font-medium text-foreground">
                This will cancel reservation <span className="font-mono bg-muted px-2 py-0.5 rounded">{booking.reservation_number}</span>
              </div>
              
              <div className="text-sm space-y-2">
                <div className="font-medium">The following actions will be performed:</div>
                <ul className="list-disc pl-5 space-y-1">
                  <li>Mark the booking as <strong>cancelled</strong> and free the date</li>
                  <li>Take staff off the event and void their unpaid pay lines</li>
                  <li>Close the balance link and any unpaid add-on payment links</li>
                  <li>Stop all reminders and automated jobs</li>
                  <li>Send cancellation notification to <strong>{booking.email}</strong></li>
                  <li>Update status in GoHighLevel</li>
                  <li>If money was collected, ask you to record the refund decision</li>
                </ul>
              </div>

              <div className="bg-destructive/10 border border-destructive/30 rounded-lg p-3 mt-3">
                <p className="text-sm font-medium text-destructive">
                  ⚠️ This action cannot be undone.
                </p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4">
            <Button 
              variant="outline" 
              onClick={() => setShowCancelDialog(false)}
              disabled={isCancelling}
            >
              Keep Booking
            </Button>
            <Button
              variant="destructive"
              onClick={handleCancelBooking}
              disabled={isCancelling}
            >
              {isCancelling ? "Cancelling..." : "Yes, Cancel Booking"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Production Configuration Dialog */}
      <Dialog
        open={showProductionDialog}
        onOpenChange={(open) => {
          if (open) productionCheck.reset();
          setShowProductionDialog(open);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Configure Production</DialogTitle>
            <DialogDescription>
              Select production package and specify working hours for staff scheduling
            </DialogDescription>
          </DialogHeader>
          
          <div className="space-y-4 py-4">
            {/* Package Selection */}
            <div className="space-y-2">
              <Label>Production Package</Label>
              <Select value={productionPackage} onValueChange={setProductionPackage}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No Production</SelectItem>
                  <SelectItem value="basic">Basic Package - ${pp.package_basic}/hr</SelectItem>
                  <SelectItem value="led">LED Package - ${pp.package_led}/hr</SelectItem>
                  <SelectItem value="workshop">Workshop Package - ${pp.package_workshop}/hr</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Time Inputs - Only show if package is selected */}
            {productionPackage !== "none" && (
              <CheckField check={productionCheck} name="production-times" className="space-y-4 border-t pt-4">
                <div className="space-y-2">
                  <Label htmlFor="prod-start">Production Start Time</Label>
                  <Input
                    id="prod-start"
                    type="time"
                    value={productionStartTime}
                    onChange={(e) => setProductionStartTime(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="prod-end">Production End Time</Label>
                  <Input
                    id="prod-end"
                    type="time"
                    value={productionEndTime}
                    onChange={(e) => setProductionEndTime(e.target.value)}
                    required
                  />
                </div>
                {booking?.booking_type === "hourly" && booking.start_time && booking.end_time && (
                  <p className="text-xs text-muted-foreground">
                    Booking time: {booking.start_time.slice(0, 5)} - {booking.end_time.slice(0, 5)}
                  </p>
                )}
              </CheckField>
            )}
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowProductionDialog(false)}
              disabled={productionLoading}
            >
              Cancel
            </Button>
            <Button
              onClick={handleSaveProduction}
              disabled={productionLoading}
            >
              {productionLoading ? "Saving..." : "Save Configuration"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add-On Invoice Dialog */}
      <CreateAddonInvoiceDialog
        open={showAddonInvoiceDialog}
        onOpenChange={setShowAddonInvoiceDialog}
        bookingId={booking.id}
        customerEmail={booking.email}
        customerName={booking.full_name}
        eventDate={booking.event_date}
        reservationNumber={booking.reservation_number || ""}
        bookingStartTime={booking.start_time}
        bookingEndTime={booking.end_time}
        alcoholAlreadyBooked={!!booking.alcohol_served}
        barSetupAlreadyBooked={!!booking.bar_setup}
        onInvoiceCreated={() => refetchAddonInvoices()}
      />

      {/* Event Hours Edit Dialog */}
      <EventHoursEditDialog
        bookingId={booking.id}
        startTime={booking.start_time}
        endTime={booking.end_time}
        open={eventHoursOpen}
        onOpenChange={setEventHoursOpen}
      />

      {/* Booking Details Edit Dialog */}
      <BookingEditDialog
        booking={booking}
        open={editDetailsOpen}
        onOpenChange={setEditDetailsOpen}
        onReschedule={() => setRescheduleOpen(true)}
      />

      {/* Per-Person Staff Hours Edit Dialog */}
      {editingAssignment && (
        <StaffHoursEditDialog
          assignment={editingAssignment}
          bookingId={booking.id}
          open={!!editingAssignment}
          onOpenChange={(o) => !o && setEditingAssignment(null)}
        />
      )}
    </div>
  );
}
