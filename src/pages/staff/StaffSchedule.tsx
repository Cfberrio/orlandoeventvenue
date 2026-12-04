import { useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon, Clock, Users } from "lucide-react";
import { useStaffAssignedBookings, useStaffScheduleData, type StaffBooking } from "@/hooks/useStaffData";
import { useStaffSession } from "@/hooks/useStaffSession";
import {
  format,
  startOfWeek,
  endOfWeek,
  startOfMonth,
  endOfMonth,
  addWeeks,
  subWeeks,
  addMonths,
  subMonths,
  eachDayOfInterval,
  isSameDay,
  isSameMonth,
  parseISO,
} from "date-fns";
import {
  formatClock,
  monthGridRange,
  sortPast,
  sortUpcoming,
  staffWorkState,
  STAFF_WORK_STATE_UI,
} from "@/lib/staffPortal";
import { eventTypeLabel } from "@/lib/eventTypes";
import StaffLoadError from "@/components/staff/StaffLoadError";
import { useNow } from "@/hooks/useNow";
import { assignmentRoleLabel } from "@/lib/staffingRoles";

// ClickUp 1dfqjx6wzvp: staff open their schedule to find their next events.
// The default is that list; the week/month grids stay for planning ahead.
// Events show two states only (Upcoming / Done), never the office pipeline.
type ViewMode = "list" | "week" | "month";

function timeRange(b: StaffBooking): string {
  const start = formatClock(b.start_time);
  const end = formatClock(b.end_time);
  if (start && end) return `${start} – ${end}`;
  return start ?? "Time not set";
}

function EventRow({ booking, now }: { booking: StaffBooking; now: Date }) {
  const state = staffWorkState(booking, now);
  const ui = STAFF_WORK_STATE_UI[state];
  const date = parseISO(booking.event_date);
  return (
    <Link
      to={`/staff/bookings/${booking.id}`}
      className={`flex items-stretch gap-4 rounded-lg border p-3 hover:bg-muted/50 transition-colors ${state === "done" ? "opacity-70" : ""}`}
    >
      <div className="flex w-14 shrink-0 flex-col items-center justify-center rounded-md bg-muted py-1">
        <span className="text-xs font-medium uppercase text-muted-foreground">{format(date, "EEE")}</span>
        <span className="text-xl font-bold leading-none">{format(date, "d")}</span>
        <span className="text-xs text-muted-foreground">{format(date, "MMM")}</span>
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold break-words">{eventTypeLabel(booking.event_type)}</span>
          <Badge variant="outline" className={ui.badge}>{ui.label}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{timeRange(booking)}</span>
          <span className="flex items-center gap-1"><Users className="h-3.5 w-3.5" />{booking.number_of_guests} guests</span>
          <span>Your role: {assignmentRoleLabel(booking.assignment_role, booking.assignment_type)}</span>
        </div>
      </div>
      <ChevronRight className="h-5 w-5 self-center text-muted-foreground" />
    </Link>
  );
}

function NextEventsList() {
  const { data, isLoading, error, refetch } = useStaffAssignedBookings();
  const now = useNow();
  const rows = data ?? [];
  const upcoming = sortUpcoming(rows.filter((b) => staffWorkState(b, now) === "upcoming"));
  const done = sortPast(rows.filter((b) => staffWorkState(b, now) === "done")).slice(0, 5);

  if (isLoading) return <div className="p-8 text-center text-muted-foreground">Loading your events...</div>;
  if (error && !data) return <StaffLoadError what="your events" error={error} onRetry={() => refetch()} />;

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Upcoming ({upcoming.length})</h2>
        {upcoming.length === 0 ? (
          <p className="rounded-lg border p-6 text-center text-muted-foreground">
            No upcoming events assigned to you. The office will assign you when there is one.
          </p>
        ) : (
          upcoming.map((b) => <EventRow key={b.assignment_id ?? b.id} booking={b} now={now} />)
        )}
      </section>
      {done.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Done</h2>
          {done.map((b) => <EventRow key={b.assignment_id ?? b.id} booking={b} now={now} />)}
        </section>
      )}
    </div>
  );
}

export default function StaffSchedule() {
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [currentDate, setCurrentDate] = useState(new Date());
  const { staffMember } = useStaffSession();
  const now = useNow();

  // ST2-13: the month grid starts on the Sunday of the first week (Dec 1, a
  // Tuesday, sits under Tue), like the admin Schedule.
  const range = viewMode === "month"
    ? monthGridRange(currentDate)
    : { start: startOfWeek(currentDate), end: endOfWeek(currentDate) };
  const dateFrom = format(range.start, "yyyy-MM-dd");
  const dateTo = format(range.end, "yyyy-MM-dd");
  // The header count covers the month itself, not the padding days.
  const periodFrom = viewMode === "month" ? format(startOfMonth(currentDate), "yyyy-MM-dd") : dateFrom;
  const periodTo = viewMode === "month" ? format(endOfMonth(currentDate), "yyyy-MM-dd") : dateTo;

  const { data, isLoading, error, refetch } = useStaffScheduleData(viewMode === "list" ? "" : dateFrom, viewMode === "list" ? "" : dateTo);
  // Used by the empty grid to offer a jump to the next event instead of a dead end.
  const { data: allBookings } = useStaffAssignedBookings();
  const periodBookings = (data?.bookings ?? []).filter((b) => b.event_date >= periodFrom && b.event_date <= periodTo);
  const nextEvent = sortUpcoming((allBookings ?? []).filter((b) => staffWorkState(b, now) === "upcoming"))[0];

  const days = eachDayOfInterval(range);

  const navigate = (direction: "prev" | "next") => {
    if (viewMode === "week") {
      setCurrentDate(direction === "prev" ? subWeeks(currentDate, 1) : addWeeks(currentDate, 1));
    } else {
      setCurrentDate(direction === "prev" ? subMonths(currentDate, 1) : addMonths(currentDate, 1));
    }
  };

  const getEventsForDay = (day: Date) =>
    sortUpcoming((data?.bookings ?? []).filter((b) => isSameDay(parseISO(b.event_date), day))).map((booking) => ({
      id: booking.assignment_id ?? booking.id,
      title: eventTypeLabel(booking.event_type),
      time: formatClock(booking.start_time) ?? "All day",
      color: STAFF_WORK_STATE_UI[staffWorkState(booking, now)].block,
      linkTo: `/staff/bookings/${booking.id}`,
      role: assignmentRoleLabel(booking.assignment_role, booking.assignment_type),
    }));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">My Schedule</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {staffMember?.full_name} ({staffMember?.role})
            {viewMode !== "list" && !isLoading && data && (
              <> • <span className="font-medium text-primary">{periodBookings.length} event{periodBookings.length !== 1 ? "s" : ""}</span> in this period</>
            )}
          </p>
        </div>
        <div className="flex gap-1">
          {(["list", "week", "month"] as const).map((mode) => (
            <Button
              key={mode}
              variant={viewMode === mode ? "default" : "outline"}
              size="sm"
              onClick={() => setViewMode(mode)}
            >
              {mode === "list" ? "My events" : mode === "week" ? "Week" : "Month"}
            </Button>
          ))}
        </div>
      </div>

      {viewMode === "list" ? (
        <NextEventsList />
      ) : (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <Button variant="ghost" size="icon" onClick={() => navigate("prev")} aria-label="Previous">
                <ChevronLeft className="h-5 w-5" />
              </Button>
              <CardTitle className="flex items-center gap-2">
                <CalendarIcon className="h-5 w-5" />
                {viewMode === "week"
                  ? `${format(startOfWeek(currentDate), "MM/dd")} - ${format(endOfWeek(currentDate), "MM/dd/yyyy")}`
                  : format(currentDate, "MMMM yyyy")}
              </CardTitle>
              <Button variant="ghost" size="icon" onClick={() => navigate("next")} aria-label="Next">
                <ChevronRight className="h-5 w-5" />
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="p-8 text-center text-muted-foreground">Loading schedule...</div>
            ) : error && !data ? (
              <StaffLoadError what="your schedule" error={error} onRetry={() => refetch()} />
            ) : periodBookings.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-muted-foreground">No events for you in this period.</p>
                {nextEvent && (
                  <Button variant="outline" size="sm" onClick={() => setCurrentDate(parseISO(nextEvent.event_date))}>
                    Go to your next event: {format(parseISO(nextEvent.event_date), "EEE, MMM d")}
                  </Button>
                )}
              </div>
            ) : (
              <>
                {/* Phones: a 7-column grid is ~43px per day, so list the days with work instead. */}
                <div className="md:hidden space-y-3">
                  {days
                    .filter((day) => getEventsForDay(day).length > 0 && (viewMode === "week" || isSameMonth(day, currentDate)))
                    .map((day) => (
                      <div key={day.toISOString()} className="space-y-2">
                        <div className={`text-sm font-semibold ${isSameDay(day, now) ? "text-primary" : "text-foreground"}`}>
                          {format(day, "EEE, MMM d")}
                        </div>
                        {getEventsForDay(day).map((event) => (
                          <Link
                            key={event.id}
                            to={event.linkTo}
                            className={`block p-3 rounded-md text-sm ${event.color} hover:opacity-90`}
                          >
                            <div className="font-medium break-words">{event.time} · {event.title}</div>
                            <div className="text-xs opacity-90">Your role: {event.role}</div>
                          </Link>
                        ))}
                      </div>
                    ))}
                </div>
                <div className="hidden md:grid gap-2 grid-cols-7">
                  {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
                    <div key={day} className="text-center text-sm font-medium text-muted-foreground py-2">
                      {day}
                    </div>
                  ))}
                  {days.map((day) => {
                    const events = getEventsForDay(day);
                    const isToday = isSameDay(day, now);
                    const outside = viewMode === "month" && !isSameMonth(day, currentDate);
                    return (
                      <div
                        key={day.toISOString()}
                        className={`min-h-[110px] border rounded-lg p-2 ${outside ? "opacity-50 " : ""}${
                          isToday ? "border-primary bg-primary/5" : "border-border bg-background"
                        }`}
                      >
                        <div className={`text-sm font-medium mb-1 ${isToday ? "text-primary" : ""}`}>{format(day, "d")}</div>
                        <div className="space-y-1">
                          {events.slice(0, 3).map((event) => (
                            <Link
                              key={event.id}
                              to={event.linkTo}
                              className={`block p-2 rounded-md text-xs ${event.color} hover:opacity-90`}
                              title={`${event.title} | Your role: ${event.role}`}
                            >
                              <div className="truncate">
                                <span className="font-medium">{event.time}</span> {event.title}
                              </div>
                              <div className="text-[10px] opacity-90 truncate">{event.role}</div>
                            </Link>
                          ))}
                          {events.length > 3 && (
                            <div className="text-xs text-muted-foreground">+{events.length - 3} more</div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
