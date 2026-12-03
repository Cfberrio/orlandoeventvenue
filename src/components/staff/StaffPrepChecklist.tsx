import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { ClipboardList } from "lucide-react";
import { format, parseISO } from "date-fns";
import { useToast } from "@/hooks/use-toast";
import { useSetPrepCheck } from "@/hooks/useStaffData";
import { prepItemsFrom, prepStatusLabel, type PrepItem, type PrepSources } from "@/lib/tableclothPrep";
import { errorText } from "@/lib/staffPortal";

export function PrepStatusBadge({ item }: { item: Pick<PrepItem, "status" | "done"> }) {
  const tone = item.done
    ? "bg-green-100 text-green-800 border-green-300"
    : item.status === "paid"
      ? "bg-emerald-100 text-emerald-800 border-emerald-300"
      : "bg-amber-100 text-amber-900 border-amber-300";
  return (
    <Badge variant="outline" className={`${tone} whitespace-normal text-left`}>
      {prepStatusLabel(item)}
    </Badge>
  );
}

/**
 * What to set out before doors open (ClickUp 1dfqjx6x0p9): tablecloths with
 * color and quantity, and setup, merged from the booking and its add-on
 * invoices. Every assigned staff member sees it; only the cleaning staff on
 * this booking can tick it (the RPC enforces the same rule).
 */
export default function StaffPrepChecklist({
  bookingId,
  sources,
  canTick,
}: {
  bookingId: string;
  sources: PrepSources;
  canTick: boolean;
}) {
  const items = prepItemsFrom(sources);
  const setPrepCheck = useSetPrepCheck();
  const { toast } = useToast();

  if (items.length === 0) return null;

  const toggle = async (item: PrepItem, done: boolean) => {
    try {
      await setPrepCheck.mutateAsync({ bookingId, item: item.key, done });
    } catch (error) {
      toast({ title: "Not saved", description: errorText(error), variant: "destructive" });
    }
  };

  return (
    <Card className="border-l-4 border-l-teal-500 bg-teal-500/5">
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <ClipboardList className="h-5 w-5 text-teal-600" />
          <span>Set out before doors open</span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3">
          {items.map((item) => {
            const id = `prep-${item.key}`;
            return (
              <li key={item.key} className="rounded-md border bg-background/70 p-3 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-3">
                    {canTick && (
                      <Checkbox
                        id={id}
                        className="mt-0.5 h-5 w-5"
                        checked={!!item.done}
                        disabled={setPrepCheck.isPending}
                        onCheckedChange={(v) => toggle(item, v === true)}
                        aria-label={`${item.label}: set out`}
                      />
                    )}
                    <label htmlFor={canTick ? id : undefined} className="text-base font-semibold leading-tight">
                      {item.label}
                    </label>
                  </div>
                  <PrepStatusBadge item={item} />
                </div>
                {item.pendingNote && <p className="text-xs text-amber-800 dark:text-amber-300">{item.pendingNote}</p>}
                {item.done?.done_at && (
                  <p className="text-xs text-muted-foreground">
                    Set out {format(parseISO(item.done.done_at), "MM/dd h:mm a")}
                    {item.done.done_by ? ` by ${item.done.done_by}` : ""}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        {!canTick && (
          <p className="text-xs text-muted-foreground mt-3">The cleaning staff on this event marks these as set out.</p>
        )}
      </CardContent>
    </Card>
  );
}
