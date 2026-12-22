import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { Loader2 } from "lucide-react";
import { KIND_TEXT, TIME_OPTIONS, endTimeOptions, reasonText, timeLabel, type ReasonCode, type RequestKind } from "@/lib/leaseRequest";

// OEV corrects a pending lessee request before approving it (2026-12-22).
// Saves through public.admin_edit_lease_request, which runs the same rules as
// a new request (the request itself left out of the overlap check). The kind
// stays; an approved request is not editable here.

export interface EditableRequest {
  table: "social" | "hours";
  id: string;
  kind: RequestKind;
  date: string;
  end_date: string;
  start: string | null;
  end: string | null;
  event_name?: string | null;
  guests?: number | null;
  notes: string | null;
  contact_name: string;
  contact_phone: string | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : "");

function timeOptions(current: string): string[] {
  return current && !TIME_OPTIONS.includes(current) ? [...TIME_OPTIONS, current].sort() : TIME_OPTIONS;
}

export default function EditLeaseRequestDialog({
  request,
  onClose,
  onSaved,
}: {
  request: EditableRequest | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { toast } = useToast();
  const [form, setForm] = useState({
    date: "",
    end_date: "",
    start: "",
    end: "",
    event_name: "",
    guests: "",
    notes: "",
    contact_name: "",
    contact_phone: "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!request) return;
    setForm({
      date: request.date,
      end_date: request.end_date,
      start: hhmm(request.start),
      end: hhmm(request.end),
      event_name: request.event_name ?? "",
      guests: request.guests ? String(request.guests) : "",
      notes: request.notes ?? "",
      contact_name: request.contact_name,
      contact_phone: request.contact_phone ?? "",
    });
    setError(null);
  }, [request]);

  if (!request) return null;
  const kind = request.kind;
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const select = "w-full h-10 rounded-md border bg-background px-3 text-sm";

  const save = async () => {
    setSaving(true);
    setError(null);
    const input: Record<string, string> = {
      date: form.date,
      notes: form.notes,
      contact_name: form.contact_name,
      contact_phone: form.contact_phone,
    };
    if (kind === "closed") input.end_date = form.end_date || form.date;
    else {
      input.start = form.start;
      input.end = form.end;
    }
    if (kind === "social") {
      input.event_name = form.event_name;
      input.guests = form.guests;
    }
    const { data, error: rpcError } = await db.rpc("admin_edit_lease_request", {
      p_kind: request.table,
      p_id: request.id,
      p_input: input,
    });
    setSaving(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    const result = data as { ok: boolean; state: string; reason?: ReasonCode } | null;
    if (!result?.ok) {
      setError(
        result?.state === "refused"
          ? reasonText(result.reason, "en")
          : "Could not save. Check the date, times and guests and try again.",
      );
      return;
    }
    toast({ title: "Request updated", description: "Nothing changes on the calendar until you approve it." });
    await onSaved();
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit request · {KIND_TEXT[kind].en.title}</DialogTitle>
          <DialogDescription>
            Fix what the lessee sent before you approve it. The same calendar rules apply. The lessee sees the new
            details on their dashboard and in the approval email.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {kind === "closed" ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="edit-date">First day</Label>
                <Input id="edit-date" type="date" value={form.date} onChange={set("date")} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-end-date">Last day</Label>
                <Input id="edit-end-date" type="date" value={form.end_date} min={form.date} onChange={set("end_date")} />
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-1">
                <Label htmlFor="edit-date">Date</Label>
                <Input id="edit-date" type="date" value={form.date} onChange={set("date")} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="edit-start">Start</Label>
                  <select id="edit-start" className={select} value={form.start} onChange={set("start")}>
                    {timeOptions(form.start).map((t) => (
                      <option key={t} value={t}>{timeLabel(t)}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="edit-end">End</Label>
                  <select id="edit-end" className={select} value={form.end} onChange={set("end")}>
                    {endTimeOptions(kind, form.start, form.end).map((t) => (
                      <option key={t} value={t}>{timeLabel(t)}</option>
                    ))}
                  </select>
                </div>
              </div>
              {kind !== "social" && form.start && form.end && form.end <= form.start && (
                <p className="text-xs text-muted-foreground">Ends the next day.</p>
              )}
            </>
          )}

          {kind === "social" && (
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1 col-span-2">
                <Label htmlFor="edit-event">Event name</Label>
                <Input id="edit-event" maxLength={120} value={form.event_name} onChange={set("event_name")} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-guests">Guests</Label>
                <Input id="edit-guests" type="number" min={1} max={500} value={form.guests} onChange={set("guests")} />
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="edit-contact">Contact name</Label>
              <Input id="edit-contact" maxLength={120} value={form.contact_name} onChange={set("contact_name")} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="edit-phone">Phone</Label>
              <Input id="edit-phone" maxLength={40} value={form.contact_phone} onChange={set("contact_phone")} />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="edit-notes">Notes</Label>
            <Textarea id="edit-notes" rows={3} maxLength={1000} value={form.notes} onChange={set("notes")} />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Close
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
