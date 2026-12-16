import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { format, parseISO } from "date-fns";
import { AlertTriangle, ChevronRight, Clock, RefreshCw, Search, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useAdminPipeline } from "@/hooks/useAdminPipeline";
import { orlandoToday } from "@/lib/orlandoDay";
import { PIPELINE_TABS, pipelineView, tabCounts, isCancelledBooking, type PipelineRow, type PipelineTab } from "@/lib/adminPipeline";
import { lifecycleLabel, paymentStatusLabel } from "@/lib/statusLabels";
import { eventTypeLabel } from "@/lib/eventTypes";
import { formatClock } from "@/lib/staffPortal";

// Pipeline (OEV Ops, phase 4): the admin's home in the app. Every client
// with a booking, by stage, with what needs attention. Tap a card for the
// full booking (payment links, invoices, staff, reschedule).

const STAGE_COLORS: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800",
  confirmed: "bg-blue-100 text-blue-800",
  pre_event_ready: "bg-indigo-100 text-indigo-800",
  in_progress: "bg-green-100 text-green-800",
  post_event: "bg-purple-100 text-purple-800",
  closed_review_complete: "bg-muted text-muted-foreground",
  cancelled: "bg-red-100 text-red-800",
};

const PAYMENT_COLORS: Record<string, string> = {
  fully_paid: "border-green-300 text-green-700",
  deposit_paid: "border-amber-300 text-amber-700",
  invoiced: "border-sky-300 text-sky-700",
  failed: "border-red-300 text-red-700",
  refunded: "border-muted-foreground/30 text-muted-foreground",
  pending: "border-muted-foreground/30 text-muted-foreground",
};

function PipelineCard({ row }: { row: PipelineRow }) {
  const b = row.booking;
  const stage = isCancelledBooking(b) ? "cancelled" : b.lifecycle_status || "pending";
  const start = formatClock(b.start_time);
  const end = formatClock(b.end_time);
  return (
    <Link
      to={`/admin/bookings/${b.id}`}
      className="block rounded-xl border bg-card p-4 shadow-sm active:bg-muted/60 hover:border-primary/40 transition-colors"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold truncate">{b.full_name}</p>
          <p className="text-xs text-muted-foreground truncate">
            {[b.reservation_number, b.company, eventTypeLabel(b.event_type)].filter(Boolean).join(" · ")}
          </p>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="font-medium">{format(parseISO(b.event_date), "EEE, MMM d")}</span>
        {start && end && (
          <span className="flex items-center gap-1 text-muted-foreground">
            <Clock className="h-3.5 w-3.5" aria-hidden />
            {start} – {end}
          </span>
        )}
        {b.number_of_guests ? (
          <span className="flex items-center gap-1 text-muted-foreground">
            <Users className="h-3.5 w-3.5" aria-hidden />
            {b.number_of_guests}
          </span>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        <Badge className={cn("border-0 font-medium", STAGE_COLORS[stage])}>{lifecycleLabel(stage)}</Badge>
        {b.payment_status && (
          <Badge variant="outline" className={cn("font-medium", PAYMENT_COLORS[b.payment_status])}>
            {paymentStatusLabel(b.payment_status)}
          </Badge>
        )}
      </div>

      {row.alerts.length > 0 && (
        <ul className="mt-3 space-y-1">
          {row.alerts.map((a) => (
            <li
              key={a.code}
              className={cn(
                "flex items-center gap-1.5 text-xs font-medium",
                a.tone === "danger" ? "text-destructive" : "text-amber-700",
              )}
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {a.label}
            </li>
          ))}
        </ul>
      )}
    </Link>
  );
}

export default function Pipeline() {
  const { data: rows, isLoading, isError, refetch, isFetching } = useAdminPipeline();
  const [tab, setTab] = useState<PipelineTab>("attention");
  const [query, setQuery] = useState("");
  const today = orlandoToday();

  const counts = useMemo(() => tabCounts(rows ?? [], today), [rows, today]);
  const visible = useMemo(() => pipelineView(rows ?? [], tab, query, today), [rows, tab, query, today]);

  return (
    <div className="space-y-4 max-w-3xl">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-foreground">Pipeline</h1>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching} aria-label="Refresh">
          <RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} />
        </Button>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          type="search"
          inputMode="search"
          placeholder="Name, email or reservation #"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="pl-9"
          aria-label="Search bookings"
        />
      </div>

      <div className="-mx-4 px-4 lg:mx-0 lg:px-0 overflow-x-auto" role="group" aria-label="Pipeline stage">
        <div className="flex gap-2 w-max pb-1">
          {PIPELINE_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={tab === t.key}
              aria-label={`${t.label} (${counts[t.key]})`}
              onClick={() => setTab(t.key)}
              className={cn(
                "whitespace-nowrap rounded-full border px-3 py-1.5 text-sm transition-colors",
                tab === t.key ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted",
              )}
            >
              {t.label}
              <span className={cn("ml-1.5 tabular-nums", tab === t.key ? "opacity-90" : "text-muted-foreground")}>
                {counts[t.key]}
              </span>
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-32 w-full rounded-xl" />
          ))}
        </div>
      ) : isError ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <p className="font-medium text-destructive">Couldn't load the pipeline.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => refetch()}>
            Try again
          </Button>
        </div>
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          {query ? "No bookings match your search." : tab === "attention" ? "Nothing needs attention." : "No bookings here."}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {visible.map((row) => (
            <PipelineCard key={row.booking.id} row={row} />
          ))}
        </div>
      )}
    </div>
  );
}
