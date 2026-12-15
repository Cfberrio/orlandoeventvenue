// Staffing per booking + pay per assignment (Luis, 2026-11-30).
// - The office picks the roles this event needs, or "No staff needed". The DB
//   readiness rule (evaluate_booking_readiness) then asks for one accepted
//   person per required role; with nothing picked it keeps the old rule.
// - Each assignment shows what it will pay: the person's rate from the Staff
//   page, unless the office sets another rate on this job (allowed until the
//   pay line is paid).
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { invalidateBookingLifecycle, useBookingStaffAssignments, type StaffAssignment } from "@/hooks/useAdminData";
import {
  STAFF_ROLE_OPTIONS,
  assignmentRoleLabel,
  describeAssignmentPay,
  effectiveStaffing,
  evaluateStaffing,
  normalizeRoles,
  validateHourlyRate,
  type StaffRoleKey,
} from "@/lib/staffingRoles";
import { payRpcArgs } from "@/lib/payOverride";
import { CheckField, useCheckFeature } from "@/lib/check-feature";

interface StaffingRow {
  required_staff_roles: string[] | null;
  no_staff_needed: boolean | null;
  booking_origin: string | null;
  alcohol_served?: boolean | null;
}

const STATE_CLASS: Record<string, string> = {
  accepted: "bg-green-100 text-green-800 border-green-300",
  pending: "bg-yellow-100 text-yellow-800 border-yellow-300",
  declined: "bg-red-100 text-red-800 border-red-300",
  missing: "bg-muted text-muted-foreground",
};
const STATE_TEXT: Record<string, string> = {
  accepted: "accepted",
  pending: "waiting for answer",
  declined: "declined",
  missing: "nobody assigned",
};

// Wrapped, not `supabase.rpc` itself: an unbound rpc loses `this` and throws.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = ((...args: unknown[]) => (supabase.rpc as any)(...args)) as any;

export default function BookingStaffingCard({ bookingId }: { bookingId: string }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: assignments } = useBookingStaffAssignments(bookingId);

  const staffing = useQuery({
    queryKey: ["booking-staffing", bookingId],
    queryFn: async () => {
      const { data, error } = await supabase.from("bookings").select("*").eq("id", bookingId).maybeSingle();
      if (error) throw error;
      return (data ?? null) as unknown as StaffingRow | null;
    },
    enabled: !!bookingId,
  });

  // Alcohol served (2026-12 bar policy): Bartender is required and locked on;
  // the database enforces the same rule (trg_bookings_alcohol_requires_bartender).
  const alcoholServed = staffing.data?.alcohol_served === true;
  const savedEff = useMemo(
    () => effectiveStaffing({
      noStaffNeeded: staffing.data?.no_staff_needed === true,
      requiredRoles: staffing.data?.required_staff_roles ?? [],
      alcoholServed: staffing.data?.alcohol_served === true,
    }),
    [staffing.data],
  );
  const savedRoles = savedEff.requiredRoles;
  const savedNoStaff = savedEff.noStaffNeeded;
  const [roles, setRoles] = useState<StaffRoleKey[]>([]);
  const [noStaff, setNoStaff] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setRoles(savedRoles);
    setNoStaff(savedNoStaff);
  }, [savedRoles, savedNoStaff]);

  const dirty = noStaff !== savedNoStaff || roles.join(",") !== savedRoles.join(",");
  const active = (assignments ?? []).filter((a) => a.status !== "cancelled");
  const view = evaluateStaffing({
    noStaffNeeded: savedNoStaff,
    requiredRoles: savedRoles,
    alcoholServed,
    assignments: active.map((a) => ({
      assignment_role: a.assignment_role,
      assignment_type: a.assignment_type ?? null,
      status: a.status ?? null,
      response_status: a.response_status ?? null,
    })),
  });

  const toggleRole = (key: StaffRoleKey, on: boolean) =>
    setRoles((prev) => normalizeRoles(on ? [...prev, key] : prev.filter((r) => r !== key)));

  const save = async () => {
    setSaving(true);
    const { data, error } = await rpc("admin_set_booking_staffing", {
      p_booking_id: bookingId,
      p_no_staff_needed: noStaff,
      p_roles: noStaff ? [] : roles,
    });
    setSaving(false);
    if (error) {
      toast({ title: "Staffing not saved", description: error.message, variant: "destructive" });
      return;
    }
    const ready = (data as { ready?: boolean } | null)?.ready === true;
    toast({
      title: "Staffing saved",
      description: ready ? "All requirements met: the booking moves to Pre-Event Ready." : "Saved. Check Pre-Event Status for what is still missing.",
    });
    queryClient.invalidateQueries({ queryKey: ["booking-staffing", bookingId] });
    invalidateBookingLifecycle(queryClient, bookingId);
  };

  // --- pay dialog --------------------------------------------------------
  const [editing, setEditing] = useState<StaffAssignment | null>(null);
  const [rate, setRate] = useState("");
  const [label, setLabel] = useState("");
  const [payBusy, setPayBusy] = useState(false);
  const rateProblem = validateHourlyRate(rate, label);

  // check feature
  const payCheck = useCheckFeature([
    {
      name: "hourly-rate",
      ok: !rateProblem,
      label: "hourly rate",
      message: rateProblem ? `${rateProblem.replace(/[.!?]+$/, "")}.` : "Please enter a valid hourly rate.",
    },
  ]);

  const openPay = (a: StaffAssignment) => {
    payCheck.reset();
    setEditing(a);
    // Start from the job's own rate, else the person's hourly rate on the Staff
    // page. For per-event staff hourly_rate holds a flat fee, never an hourly rate.
    const staffRate = a.staff_member?.payroll_type === "hourly" ? Number(a.staff_member?.hourly_rate ?? 0) : 0;
    setRate(a.pay_hourly_rate != null ? String(a.pay_hourly_rate) : staffRate > 0 ? String(staffRate) : "");
    setLabel(a.pay_label ?? "");
  };

  const savePay = async (mode: "hourly" | "computed") => {
    if (payBusy) return;
    if (mode === "hourly" && !payCheck.run()) return;
    if (!editing) return;
    if (mode === "hourly") {
      const problem = validateHourlyRate(rate, label);
      if (problem) {
        return;
      }
    }
    setPayBusy(true);
    const { error } = await rpc(
      "admin_set_assignment_pay",
      payRpcArgs(editing.id, { mode, amount: "", reason: "", rate, label }),
    );
    setPayBusy(false);
    if (error) {
      toast({ title: "Pay not changed", description: error.message, variant: "destructive" });
      return;
    }
    toast({
      title: "Pay updated",
      description: mode === "hourly" ? `${editing.staff_member?.full_name ?? "Staff"}: $${Number(rate).toFixed(2)}/h` : "Back to the staff member's own rate",
    });
    setEditing(null);
    queryClient.invalidateQueries({ queryKey: ["booking-staff-assignments", bookingId] });
  };

  return (
    <Card className="mb-4">
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">Staffing for this event</CardTitle>
        <p className="text-sm text-muted-foreground">
          Pick the roles this event needs. Pre-Event Ready waits for one accepted person per role. Nothing picked: everyone
          assigned must accept.
        </p>
      </CardHeader>
      <CardContent className="space-y-5">
        {staffing.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : staffing.error ? (
          <p className="text-sm text-destructive">Could not load staffing: {(staffing.error as Error).message}</p>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <Checkbox
                id="no-staff-needed"
                checked={noStaff}
                disabled={alcoholServed}
                onCheckedChange={(c) => setNoStaff(c === true)}
              />
              <Label htmlFor="no-staff-needed" className="cursor-pointer">
                No staff needed for this event
              </Label>
            </div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {STAFF_ROLE_OPTIONS.map((o) => (
                <div key={o.key} className="flex items-start gap-2">
                  <Checkbox
                    id={`role-${o.key}`}
                    checked={!noStaff && roles.includes(o.key)}
                    disabled={noStaff || (alcoholServed && o.key === "bartender")}
                    onCheckedChange={(c) => toggleRole(o.key, c === true)}
                  />
                  <Label htmlFor={`role-${o.key}`} className={`cursor-pointer ${noStaff ? "opacity-50" : ""}`}>
                    {o.label}
                    <span className="block text-xs font-normal text-muted-foreground">{o.hint}</span>
                  </Label>
                </div>
              ))}
            </div>
            {alcoholServed && (
              <p className="text-xs text-muted-foreground" data-testid="alcohol-bartender-note">
                Alcohol is served at this event, so an OEV bartender is required.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" onClick={save} disabled={!dirty || saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save staffing
              </Button>
              <span className="text-sm text-muted-foreground" data-testid="staffing-summary">
                {view.summary}
              </span>
            </div>
            {view.mode === "roles" && (
              <div className="flex flex-wrap gap-2">
                {view.roles.map((r) => (
                  <Badge key={r.key} variant="outline" className={STATE_CLASS[r.state]}>
                    {r.label}: {STATE_TEXT[r.state]}
                  </Badge>
                ))}
              </div>
            )}
          </>
        )}

        {active.length > 0 && (
          <div className="space-y-2 border-t pt-4">
            <p className="text-sm font-medium">Pay per assignment</p>
            <ul className="space-y-1">
              {active.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>
                    {a.staff_member?.full_name ?? "Staff"} · {assignmentRoleLabel(a.assignment_role, a.assignment_type)}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="text-muted-foreground">
                      {describeAssignmentPay({
                        assignment_role: a.assignment_role,
                        assignment_type: a.assignment_type ?? null,
                        cleaning_type: a.cleaning_type ?? null,
                        pay_override_mode: a.pay_override_mode ?? null,
                        pay_override_amount: a.pay_override_amount ?? null,
                        pay_hourly_rate: a.pay_hourly_rate ?? null,
                        pay_label: a.pay_label ?? null,
                        staff_payroll_type: a.staff_member?.payroll_type ?? null,
                        staff_hourly_rate: a.staff_member?.hourly_rate ?? null,
                      })}
                    </span>
                    <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => openPay(a)}>
                      <Pencil className="mr-1 h-3 w-3" />
                      Rate
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>

      <Dialog open={!!editing} onOpenChange={(o) => { if (!o) { setEditing(null); payCheck.reset(); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Hourly rate for this job</DialogTitle>
            <DialogDescription>
              {editing?.staff_member?.full_name} · {assignmentRoleLabel(editing?.assignment_role, editing?.assignment_type)}. Pay = hours worked × this rate, for this job only.
              The person's usual rate is set on the Staff page. You can change it until the pay line is marked paid.
            </DialogDescription>
          </DialogHeader>
          <CheckField check={payCheck} name="hourly-rate" className="space-y-3">
            <div className="space-y-1">
              <Label>Rate ($ per hour) *</Label>
              <Input type="number" min="0" step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Label on the pay line</Label>
              <Input value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder="Production, Event setup, Bartender…" />
            </div>
          </CheckField>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => savePay("computed")} disabled={payBusy}>
              Use staff rate
            </Button>
            <Button onClick={() => savePay("hourly")} disabled={payBusy}>
              {payBusy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save rate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
