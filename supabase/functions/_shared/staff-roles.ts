// Role labels for staff emails (ClickUp 1dfqjx6y5nt). Same mapping as
// public._staff_role_key and src/lib/staffingRoles.ts: the database stores
// "Custodial" / "Bar Vendor", staff read "Cleaning" / "Bartender".
export function staffRoleLabel(assignmentRole: string | null | undefined, assignmentType?: string | null): string {
  const role = assignmentRole ?? "";
  const type = assignmentType ?? "";
  if (type === "bar_service" || role === "Bar Vendor" || role === "Bartender") return "Bartender";
  if (role === "Custodial" || role === "cleaner" || type === "cleaning") return "Cleaning";
  if (role === "Production" || type === "production") return "Production";
  if (role === "Assistant") return "Assistant";
  return role ? role.charAt(0).toUpperCase() + role.slice(1).toLowerCase() : "Staff";
}
