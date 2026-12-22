import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { Check, Loader2 } from "lucide-react";
import type { RequestKind } from "@/lib/leaseRequest";

// What the OEV Lessee Dashboard (ClickUp 1dfqjx71c82) adds to a request row on
// the Leases page: where it came from, a withdraw or cancel ask from the
// lessee, and the by-hand checklist for the calendars nothing syncs
// (Peerspace and the staff Google Calendar, which GHL follows).

export interface LesseeExtraFields {
  status: "pending" | "approved" | "declined" | "cancelled";
  portal_session_id?: string | null;
  withdrawn_at?: string | null;
  cancel_requested_at?: string | null;
  cancel_request_note?: string | null;
  outside_calendars?: "done" | "undone" | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

const OUTSIDE_TODO: Record<RequestKind, string> = {
  closed:
    "Google Calendar (staff; GHL follows it): remove their hours on these days. Peerspace: their weekly hours already keep these hours closed there; open them only if Peerspace should sell them.",
  change:
    "Google Calendar: replace their hours that day with the new ones. Peerspace (OEV account): block the new hours that fall outside their weekly closed hours.",
  extra:
    "Google Calendar: add these hours. Peerspace (OEV account): block these hours (end date = next day when it runs past midnight).",
  social:
    "Google Calendar: add the social with these same hours (it ends by 11:59 PM). Peerspace (OEV account): block these hours, up to 6 AM when it ends at 11:59 PM.",
};

const OUTSIDE_UNDO: Record<RequestKind, string> = {
  closed: "The day off was cancelled: put their hours back in Google Calendar (and close them again on Peerspace if you opened them).",
  change: "The change was cancelled: put their usual hours back in Google Calendar and remove the Peerspace block.",
  extra: "The extra hours were cancelled: remove them from Google Calendar and Peerspace.",
  social: "The social was cancelled: remove it from Google Calendar and Peerspace.",
};

/** Small badges next to the status. */
export function LesseeBadges({ row }: { row: LesseeExtraFields }) {
  return (
    <>
      {row.portal_session_id && <Badge variant="outline">Lessee Dashboard</Badge>}
      {row.withdrawn_at && <Badge variant="outline">Withdrawn by lessee</Badge>}
      {row.cancel_requested_at && row.status === "approved" && (
        <Badge variant="destructive">Lessee asks to cancel</Badge>
      )}
    </>
  );
}

/** Lines under the row: the cancel ask and the by-hand calendar checklist. */
export function LesseeRequestExtras({
  kind,
  id,
  row,
  onChanged,
}: {
  kind: RequestKind;
  id: string;
  row: LesseeExtraFields;
  onChanged: () => Promise<void> | void;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const mark = async (state: "done" | "undone" | null) => {
    setBusy(true);
    const { error } = await db.rpc("mark_lease_request_outside", { p_kind: kind, p_id: id, p_state: state });
    setBusy(false);
    if (error) {
      toast({ title: "Could not save", description: error.message, variant: "destructive" });
      return;
    }
    await onChanged();
  };

  const approvedTodo = row.status === "approved" && row.outside_calendars !== "done";
  const approvedDone = row.status === "approved" && row.outside_calendars === "done";
  const undoTodo = row.status === "cancelled" && !row.withdrawn_at && row.outside_calendars === "done";
  const undoDone = row.status === "cancelled" && row.outside_calendars === "undone";

  return (
    <div className="space-y-1">
      {row.withdrawn_at && (
        <div className="text-muted-foreground">
          Withdrawn by the lessee on {new Date(row.withdrawn_at).toLocaleString("en-US")}. No email goes out for this.
        </div>
      )}
      {row.cancel_requested_at && row.status === "approved" && (
        <div className="rounded-md border border-red-200 bg-red-50 p-2 text-red-900">
          The lessee asked to cancel this on {new Date(row.cancel_requested_at).toLocaleString("en-US")}
          {row.cancel_request_note ? `: "${row.cancel_request_note}"` : "."} Use Cancel if you agree; they get an email.
        </div>
      )}
      {(approvedTodo || undoTodo) && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900 space-y-2">
          <p>
            <span className="font-medium">By hand: </span>
            {approvedTodo ? OUTSIDE_TODO[kind] : OUTSIDE_UNDO[kind]}
          </p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void mark(approvedTodo ? "done" : "undone")}>
            {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Check className="h-4 w-4 mr-1" />}
            {approvedTodo ? "Peerspace + Google done" : "Removed from Peerspace + Google"}
          </Button>
        </div>
      )}
      {(approvedDone || undoDone) && (
        <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <span>{approvedDone ? "Peerspace + Google Calendar updated by hand." : "Removed from Peerspace + Google Calendar."}</span>
          <button
            type="button"
            className="underline-offset-4 hover:underline disabled:opacity-50"
            disabled={busy}
            onClick={() => void mark(approvedDone ? null : "done")}
          >
            Undo mark
          </button>
        </div>
      )}
    </div>
  );
}
