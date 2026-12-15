import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Users, Plus, Edit, Filter } from "lucide-react";
import { useStaffMembers, useCreateStaffMember, useUpdateStaffMember } from "@/hooks/useAdminData";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import {
  PAYROLL_TYPES,
  payExplanation,
  rateField,
  staffPayNeedsAttention,
  staffPaySummary,
  staffPayValues,
  staffRoleOptions,
  validateStaffPay,
  type PayrollType,
} from "@/lib/staffPay";
import { ASSIGNMENT_ROLE_OPTIONS, assignmentRoleLabel } from "@/lib/staffingRoles";
import { staffSaveErrorMessage } from "@/lib/staffForm";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

// Stored values stay Custodial / Bar Vendor (payroll, portal, reminders and GHL
// key on them); the office reads the same labels as everywhere else:
// Production · Cleaning · Assistant · Bartender (ClickUp 1dfqjx6y5nt).
const staffRoles = ASSIGNMENT_ROLE_OPTIONS.map((o) => o.value);
const roleText = (role: string) => assignmentRoleLabel(role);

const PAY_HELP =
  "Payroll uses the pay set here. Change it any time: it applies to every job completed from now on. Pay lines already built or paid do not change. A rate set on one booking (Staff tab → Rate) wins for that job.";

export default function Staff() {
  const { toast } = useToast();
  const [roleFilter, setRoleFilter] = useState<string>("");
  const [activeFilter, setActiveFilter] = useState<string>("");
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<string | null>(null);

  // Form state
  const [formName, setFormName] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formRole, setFormRole] = useState("");
  const [formActive, setFormActive] = useState(true);
  const [formPayType, setFormPayType] = useState<PayrollType>("hourly");
  const [formRate, setFormRate] = useState("");

  const { data: staffMembers, isLoading } = useStaffMembers({
    role: roleFilter && roleFilter !== "all" ? roleFilter : undefined,
    isActive: activeFilter === "all" || activeFilter === "" ? undefined : activeFilter === "true",
  });

  const createStaff = useCreateStaffMember();
  const updateStaff = useUpdateStaffMember();

  const payError = () => validateStaffPay({ payrollType: formPayType, role: formRole, rate: formRate });
  const payValues = () => staffPayValues({ payrollType: formPayType, role: formRole, rate: formRate });

  // check feature
  const check = useCheckFeature([
    { name: "name", ok: !!formName, label: "full name", message: "Please enter a full name." },
    { name: "role", ok: !!formRole, label: "role", message: "Please choose a role." },
    {
      name: "pay",
      ok: !formRole || !payError(),
      label: "pay details",
      message: (formRole && payError()) || "Please complete the pay details.",
    },
  ]);

  const resetForm = () => {
    check.reset();
    setFormName("");
    setFormEmail("");
    setFormPhone("");
    setFormRole("");
    setFormActive(true);
    setFormPayType("hourly");
    setFormRate("");
  };

  // hourly_rate means $/h for hourly staff and a flat fee for per-event staff:
  // never carry one into the other when the pay type changes.
  const changePayType = (v: string) => {
    if (v !== formPayType) setFormRate("");
    setFormPayType(v as PayrollType);
  };

  const handleAdd = async () => {
    if (createStaff.isPending) return;
    if (!check.run()) return;
    if (!formName || !formRole) {
      return;
    }
    const pErr = payError();
    if (pErr) {
      return;
    }
    try {
      await createStaff.mutateAsync({
        full_name: formName,
        email: formEmail.trim() || null,
        phone: formPhone || null,
        role: formRole,
        is_active: formActive,
        ...payValues(),
      });
      toast({ title: "Staff member added" });
      setIsAddOpen(false);
      resetForm();
    } catch (e) {
      toast({ title: "Failed to add staff member", description: staffSaveErrorMessage(e), variant: "destructive" });
    }
  };

  const handleEdit = (staff: {
    id: string;
    full_name: string;
    email: string | null;
    phone: string | null;
    role: string;
    is_active: boolean;
    payroll_type?: string | null;
    hourly_rate?: number | null;
  }) => {
    check.reset();
    setEditingStaff(staff.id);
    setFormName(staff.full_name);
    setFormEmail(staff.email || "");
    setFormPhone(staff.phone || "");
    setFormRole(staff.role);
    setFormActive(staff.is_active);
    setFormPayType((staff.payroll_type as PayrollType) || "none");
    setFormRate(staff.hourly_rate != null && Number(staff.hourly_rate) > 0 ? String(staff.hourly_rate) : "");
  };

  const handleUpdate = async () => {
    if (updateStaff.isPending) return;
    if (!check.run()) return;
    if (!editingStaff || !formName || !formRole) {
      return;
    }
    const pErr = payError();
    if (pErr) {
      return;
    }
    try {
      await updateStaff.mutateAsync({
        id: editingStaff,
        updates: {
          full_name: formName,
          email: formEmail.trim() || null,
          phone: formPhone || null,
          role: formRole,
          is_active: formActive,
          ...payValues(),
        },
      });
      toast({ title: "Staff member updated" });
      setEditingStaff(null);
      resetForm();
    } catch (e) {
      toast({ title: "Failed to update staff member", description: staffSaveErrorMessage(e), variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Staff</h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            Each person's role and pay. {PAY_HELP}
          </p>
        </div>
        <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
          <DialogTrigger asChild>
            <Button onClick={resetForm}>
              <Plus className="h-4 w-4 mr-2" />
              Add Staff Member
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add Staff Member</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <CheckField check={check} name="name">
                <label className="text-sm font-medium">Full Name *</label>
                <Input value={formName} onChange={(e) => setFormName(e.target.value)} />
              </CheckField>
              <div>
                <label className="text-sm font-medium">Email</label>
                <Input type="email" value={formEmail} onChange={(e) => setFormEmail(e.target.value)} />
              </div>
              <div>
                <label className="text-sm font-medium">Phone</label>
                <Input value={formPhone} onChange={(e) => setFormPhone(e.target.value)} />
              </div>
              <CheckField check={check} name="role">
                <label className="text-sm font-medium">Role *</label>
                <Select value={formRole} onValueChange={setFormRole}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select role" />
                  </SelectTrigger>
                  <SelectContent>
                    {staffRoles.map((role) => (
                      <SelectItem key={role} value={role}>
                        {roleText(role)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </CheckField>
              <CheckField check={check} name="pay" className="space-y-4">
                <label className="text-sm font-medium">Pay type *</label>
                <Select value={formPayType} onValueChange={changePayType}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYROLL_TYPES.map((t) => (
                      <SelectItem key={t.value} value={t.value}>
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {rateField(formPayType, formRole) && (
                  <div>
                    <label className="text-sm font-medium">{rateField(formPayType, formRole)!.label}</label>
                    <Input type="number" min="0" step="0.01" value={formRate} onChange={(e) => setFormRate(e.target.value)} />
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  {payExplanation(formPayType, formRole, formRate ? Number(formRate) : null)}
                </p>
              </CheckField>
              <p className="text-xs text-muted-foreground">{PAY_HELP}</p>
              <div className="flex items-center gap-2">
                <Checkbox checked={formActive} onCheckedChange={(c) => setFormActive(!!c)} />
                <label className="text-sm">Active</label>
              </div>
              <CheckSummary check={check} />
              <Button onClick={handleAdd} className="w-full" disabled={createStaff.isPending}>
                Add Staff Member
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Filters */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg flex items-center gap-2">
            <Filter className="h-4 w-4" />
            Filters
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium mb-1 block">Role</label>
              <Select value={roleFilter} onValueChange={setRoleFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="All roles" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All roles</SelectItem>
                  {staffRoles.map((role) => (
                    <SelectItem key={role} value={role}>
                      {roleText(role)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-sm font-medium mb-1 block">Status</label>
              <Select value={activeFilter} onValueChange={setActiveFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="All" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="true">Active</SelectItem>
                  <SelectItem value="false">Inactive</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Staff Table */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5" />
            Staff Members
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <p className="text-muted-foreground">Loading staff..</p>
          ) : staffMembers?.length === 0 ? (
            <p className="text-muted-foreground">No staff members found</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Pay</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Added</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {staffMembers?.map((staff) => (
                  <TableRow key={staff.id}>
                    <TableCell className="font-medium">{staff.full_name}</TableCell>
                    <TableCell>{staff.email || "-"}</TableCell>
                    <TableCell>{staff.phone || "-"}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{roleText(staff.role)}</Badge>
                    </TableCell>
                    <TableCell className="text-sm">
                      <span className={staffPayNeedsAttention(staff.payroll_type, staff.role, staff.hourly_rate) ? "text-amber-600" : undefined}>
                        {staffPaySummary(staff.payroll_type, staff.role, staff.hourly_rate)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge variant={staff.is_active ? "default" : "secondary"}>
                        {staff.is_active ? "Active" : "Inactive"}
                      </Badge>
                    </TableCell>
                    <TableCell>{format(new Date(staff.created_at), "MM/dd/yyyy")}</TableCell>
                    <TableCell>
                      <Dialog open={editingStaff === staff.id} onOpenChange={(open) => !open && setEditingStaff(null)}>
                        <DialogTrigger asChild>
                          <Button variant="ghost" size="icon" onClick={() => handleEdit(staff)}>
                            <Edit className="h-4 w-4" />
                          </Button>
                        </DialogTrigger>
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>Edit Staff Member</DialogTitle>
                          </DialogHeader>
                          <div className="space-y-4">
                            <CheckField check={check} name="name">
                              <label className="text-sm font-medium">Full Name *</label>
                              <Input value={formName} onChange={(e) => setFormName(e.target.value)} />
                            </CheckField>
                            <div>
                              <label className="text-sm font-medium">Email</label>
                              <Input type="email" value={formEmail} onChange={(e) => setFormEmail(e.target.value)} />
                            </div>
                            <div>
                              <label className="text-sm font-medium">Phone</label>
                              <Input value={formPhone} onChange={(e) => setFormPhone(e.target.value)} />
                            </div>
                            <CheckField check={check} name="role">
                              <label className="text-sm font-medium">Role *</label>
                              <Select value={formRole} onValueChange={setFormRole}>
                                <SelectTrigger>
                                  <SelectValue placeholder="Select role" />
                                </SelectTrigger>
                                <SelectContent>
                                  {staffRoleOptions(staffRoles, formRole).map((role) => (
                                    <SelectItem key={role} value={role}>
                                      {staffRoles.includes(role) ? roleText(role) : `${role} (old role: pick Cleaning or another)`}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </CheckField>
                            <CheckField check={check} name="pay" className="space-y-4">
                              <label className="text-sm font-medium">Pay type *</label>
                              <Select value={formPayType} onValueChange={changePayType}>
                                <SelectTrigger>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {PAYROLL_TYPES.map((t) => (
                                    <SelectItem key={t.value} value={t.value}>
                                      {t.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {rateField(formPayType, formRole) && (
                                <div>
                                  <label className="text-sm font-medium">{rateField(formPayType, formRole)!.label}</label>
                                  <Input type="number" min="0" step="0.01" value={formRate} onChange={(e) => setFormRate(e.target.value)} />
                                </div>
                              )}
                              <p className="text-xs text-muted-foreground">
                                {payExplanation(formPayType, formRole, formRate ? Number(formRate) : null)}
                              </p>
                            </CheckField>
                            <p className="text-xs text-muted-foreground">{PAY_HELP}</p>
                            <div className="flex items-center gap-2">
                              <Checkbox checked={formActive} onCheckedChange={(c) => setFormActive(!!c)} />
                              <label className="text-sm">Active</label>
                            </div>
                            <CheckSummary check={check} />
                            <Button onClick={handleUpdate} className="w-full" disabled={updateStaff.isPending}>
                              Update Staff Member
                            </Button>
                          </div>
                        </DialogContent>
                      </Dialog>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
