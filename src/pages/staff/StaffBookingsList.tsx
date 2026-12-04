import { Link } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Calendar, Users, Clock, FileText, ChevronRight, UserMinus, Check, X } from "lucide-react";
import { useStaffAssignedBookings, useRemoveStaffAssignment, useRespondToAssignment } from "@/hooks/useStaffData";
import { prepItemsFrom } from "@/lib/tableclothPrep";
import { eventTypeLabel } from "@/lib/eventTypes";
import { PrepStatusBadge } from "@/components/staff/StaffPrepChecklist";
import { useStaffSession } from "@/hooks/useStaffSession";
import StaffLoadError from "@/components/staff/StaffLoadError";
import { useNow } from "@/hooks/useNow";
import { format, parseISO } from "date-fns";
import { useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { getAssignmentHours } from "@/lib/assignmentHours";
import { answerBeforeLabel, canSelfUnassign, errorText, isCleaningAssignment, sortPast, sortUpcoming, staffWorkState, STAFF_WORK_STATE_UI } from "@/lib/staffPortal";
import { assignmentRoleLabel } from "@/lib/staffingRoles";

export default function StaffBookingsList() {
  const { staffMember } = useStaffSession();
  const { data: bookings, isLoading, error, refetch } = useStaffAssignedBookings();

  // ClickUp 1dfqjx6wzvp: two states only. An event is Upcoming until it ends
  // (Orlando time), then Done, so custodial sees "go clean" the same night.
  // get_staff_bookings already drops cancelled bookings.
  const now = useNow();
  const upcomingBookings = sortUpcoming(bookings?.filter((b) => staffWorkState(b, now) === "upcoming") || []);
  const pastBookings = sortPast(bookings?.filter((b) => staffWorkState(b, now) === "done") || []);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  // A failed background refetch keeps the cached list; only a load with no data is an error.
  if (error && !bookings) {
    return <StaffLoadError what="your bookings" error={error} onRetry={() => refetch()} />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">My Bookings</h1>
        <p className="text-muted-foreground">
          Welcome, {staffMember?.full_name}. Here are your assigned bookings.
        </p>
      </div>

      {/* Upcoming Bookings */}
      <div className="space-y-4">
        <h2 className="text-lg font-semibold text-foreground">Upcoming</h2>
        {upcomingBookings.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center">
              <p className="text-muted-foreground">No upcoming bookings assigned to you.</p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4">
            {upcomingBookings.map((booking) => (
              <BookingCard key={booking.assignment_id ?? booking.id} booking={booking} />
            ))}
          </div>
        )}
      </div>

      {/* Past Bookings */}
      {pastBookings.length > 0 && (
        <div className="space-y-4">
          <h2 className="text-lg font-semibold text-foreground">Done</h2>
          <div className="grid gap-4">
            {pastBookings.slice(0, 10).map((booking) => (
              <BookingCard key={booking.assignment_id ?? booking.id} booking={booking} isPast />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function BookingCard({ booking, isPast }: { booking: any; isPast?: boolean }) {
  const isProduction = booking.assignment_role === "Production";
  // Bar-service card only for the Bar Service card's assignment; a bartender
  // added from the Staff tab (no bar package) has no client to contact.
  const isBarVendor = booking.assignment_type === "bar_service";
  const hasPackage = booking.package && booking.package !== "none";
  const hours = getAssignmentHours({
    scheduledStartTime: booking.scheduled_start_time ?? null,
    scheduledEndTime: booking.scheduled_end_time ?? null,
    assignmentRole: booking.assignment_role,
    packageName: booking.package ?? null,
    packageStartTime: booking.package_start_time ?? null,
    packageEndTime: booking.package_end_time ?? null,
    bookingStartTime: booking.start_time ?? null,
    bookingEndTime: booking.end_time ?? null,
  });
  const [showUnassignDialog, setShowUnassignDialog] = useState(false);
  const [assignmentIdToRemove, setAssignmentIdToRemove] = useState<string | null>(null);
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const removeAssignment = useRemoveStaffAssignment();
  const respondToAssignment = useRespondToAssignment();
  const { toast } = useToast();
  const isPendingResponse = booking.response_status === "pending";

  const handleRespond = async (response: "accepted" | "rejected") => {
    try {
      await respondToAssignment.mutateAsync({
        bookingId: booking.id,
        assignmentId: booking.assignment_id,
        response,
      });
      toast({
        title: response === "accepted" ? "Assignment accepted" : "Assignment declined",
        description: "Thanks. The office will see your answer.",
      });
      setShowRejectDialog(false);
    } catch (error) {
      toast({
        title: "Your answer was not saved",
        description: errorText(error),
        variant: "destructive",
      });
    }
  };
  
  const handleUnassignClick = (assignmentId: string) => {
    setAssignmentIdToRemove(assignmentId);
    setShowUnassignDialog(true);
  };
  
  const handleConfirmUnassign = async () => {
    if (!assignmentIdToRemove) return;
    
    try {
      await removeAssignment.mutateAsync({
        bookingId: booking.id,
        assignmentId: assignmentIdToRemove,
      });
      
      toast({
        title: "You are off this booking",
        description: "The office was told so they can find someone else.",
      });
      
      setShowUnassignDialog(false);
      setAssignmentIdToRemove(null);
    } catch (error) {
      toast({
        title: "You are still on this booking",
        description: errorText(error),
        variant: "destructive",
      });
    }
  };

  const unassignAllowed = canSelfUnassign(booking.event_date, booking.start_time);
  const answerBefore = answerBeforeLabel(booking.event_date);
  
  return (
    <>
      <Card className={`${isPast ? "opacity-70" : ""} ${isProduction && hasPackage ? "border-l-4 border-l-purple-500 bg-purple-500/5" : ""} ${isBarVendor ? "border-l-4 border-l-amber-500 bg-amber-500/5" : ""}`}>
        <CardContent className="p-4">
          <div className="flex items-start justify-between gap-2 sm:gap-4">
            <div className="flex-1 min-w-0 space-y-3">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant="outline" className={STAFF_WORK_STATE_UI[isPast ? "done" : "upcoming"].badge}>
                  {STAFF_WORK_STATE_UI[isPast ? "done" : "upcoming"].label}
                </Badge>
                <Badge variant="secondary">
                  {assignmentRoleLabel(booking.assignment_role, booking.assignment_type)}
                </Badge>
                {booking.response_status === "accepted" && (
                  <Badge className="bg-green-100 text-green-800 border-green-300">✓ Accepted</Badge>
                )}
                {booking.response_status === "rejected" && (
                  <Badge className="bg-red-100 text-red-800 border-red-300">✗ Rejected</Badge>
                )}
                {booking.reservation_number && (
                  <span className="text-sm font-mono text-muted-foreground">
                    {booking.reservation_number}
                  </span>
                )}
              </div>
              
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Calendar className="h-4 w-4" />
                  <span>{format(parseISO(booking.event_date), "MM/dd/yyyy")}</span>
                </div>
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Clock className="h-4 w-4" />
                  {hours.source === "package" ? (
                    <Badge className="bg-purple-600 text-white flex items-center gap-1">
                      <span>🎬</span>
                      <span>{hours.start?.slice(0, 5)} - {hours.end?.slice(0, 5)}</span>
                    </Badge>
                  ) : (
                    <span>
                      {hours.start?.slice(0, 5)} - {hours.end?.slice(0, 5)}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Users className="h-4 w-4" />
                  <span>{booking.number_of_guests} guests</span>
                </div>
                <div className="flex items-center gap-2 text-muted-foreground">
                  <FileText className="h-4 w-4" />
                  <span>{eventTypeLabel(booking.event_type)}</span>
                </div>
              </div>

              {/* What to set out (tablecloths color + qty, setup), 1dfqjx6x0p9 */}
              {prepItemsFrom(booking.prep).length > 0 && (
                <div className="rounded-md border border-teal-300/60 bg-teal-50 dark:bg-teal-950/20 p-3 space-y-1.5">
                  {prepItemsFrom(booking.prep).map((item) => (
                    <div key={item.key} className="flex items-center gap-2 flex-wrap text-sm">
                      <span className="font-semibold text-teal-900 dark:text-teal-200">{item.label}</span>
                      <PrepStatusBadge item={item} />
                    </div>
                  ))}
                </div>
              )}

              {/* Bar Vendor: show bar service summary + contact status */}
              {isBarVendor && (
                <div className="rounded-md border border-amber-300/60 bg-amber-50 dark:bg-amber-950/20 p-3 space-y-2">
                  <div className="flex items-center gap-2 flex-wrap text-sm">
                    <span className="font-semibold text-amber-800 dark:text-amber-200">🍷 Bar Service</span>
                    <Badge variant="outline" className="bg-white/60 dark:bg-background/60">
                      {booking.bar_package_label || booking.bar_package || "—"}
                    </Badge>
                    {booking.bar_guest_count != null && (
                      <span className="text-muted-foreground">{booking.bar_guest_count} guests</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    {booking.bar_customer_contacted || booking.customer_contacted ? (
                      <Badge className="bg-green-100 text-green-800 border-green-300">✓ Customer Contacted</Badge>
                    ) : (
                      <Badge className="bg-yellow-100 text-yellow-800 border-yellow-300">Awaiting Customer Contact</Badge>
                    )}
                    {booking.customer_contact_due_at && !(booking.bar_customer_contacted || booking.customer_contacted) && (
                      <span className="text-muted-foreground">
                        Due: {format(parseISO(booking.customer_contact_due_at), "MM/dd HH:mm")}
                      </span>
                    )}
                  </div>
                </div>
              )}
              {/* Done + cleaning: the next step is the cleaning report. */}
              {isPast && isCleaningAssignment(booking.assignment_role, booking.assignment_type) && (
                <div className="pt-1">
                  <Button asChild size="sm" variant="outline">
                    <Link to={`/staff/bookings/${booking.id}/cleaning-report`}>
                      <FileText className="h-4 w-4 mr-2" />
                      Cleaning report
                    </Link>
                  </Button>
                </div>
              )}
              {/* Pending response: accept / reject */}
              {!isPast && booking.assignment_id && isPendingResponse && (
                <div className="rounded-md border border-blue-300/60 bg-blue-50 dark:bg-blue-950/20 p-3 space-y-2">
                  <div className="flex items-center gap-2 flex-wrap text-sm">
                    <span className="font-semibold text-blue-800 dark:text-blue-200">
                      Do you accept this assignment?
                    </span>
                    {answerBefore && (
                      <span className="text-xs text-muted-foreground">
                        {answerBefore}. The event is not ready until you accept.
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      className="bg-green-600 hover:bg-green-700 text-white"
                      disabled={respondToAssignment.isPending}
                      onClick={() => handleRespond("accepted")}
                    >
                      <Check className="h-4 w-4 mr-2" />
                      Accept
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-destructive hover:text-destructive hover:bg-destructive/10"
                      disabled={respondToAssignment.isPending}
                      onClick={() => setShowRejectDialog(true)}
                    >
                      <X className="h-4 w-4 mr-2" />
                      Reject
                    </Button>
                  </div>
                </div>
              )}
              {!isPast && booking.assignment_id && !isPendingResponse && booking.response_status !== "rejected" && !unassignAllowed && (
                <p className="pt-2 text-xs text-muted-foreground">
                  Can't make it? Call the office at (407) 974-5979. Unassigning online closes 48 hours before the event.
                </p>
              )}
              {!isPast && booking.assignment_id && !isPendingResponse && booking.response_status !== "rejected" && unassignAllowed && (
                <div className="pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleUnassignClick(booking.assignment_id)}
                    className="text-destructive hover:text-destructive hover:bg-destructive/10"
                  >
                    <UserMinus className="h-4 w-4 mr-2" />
                    Unassign Me
                  </Button>
                </div>
              )}
            </div>
            
            <Button asChild variant="ghost" size="icon">
              <Link to={`/staff/bookings/${booking.id}`}>
                <ChevronRight className="h-5 w-5" />
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      <AlertDialog open={showRejectDialog} onOpenChange={setShowRejectDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reject this assignment?</AlertDialogTitle>
            <AlertDialogDescription>
              You will decline working this event. The office will see it so they can assign someone else.
              Are you sure you want to continue?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => handleRespond("rejected")}
              className="bg-destructive hover:bg-destructive/90"
            >
              Yes, reject assignment
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showUnassignDialog} onOpenChange={setShowUnassignDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Unassign from this booking?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes you from this event. The office will be told by email.
              Are you sure you want to continue?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmUnassign} className="bg-destructive hover:bg-destructive/90">
              Yes, unassign me
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
