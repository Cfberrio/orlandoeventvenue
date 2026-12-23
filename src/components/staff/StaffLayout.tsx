import { useMemo } from "react";
import { Outlet, useNavigate } from "react-router-dom";
import { CalendarDays, Package, Calendar, ClipboardList, DollarSign } from "lucide-react";
import DashboardShell from "@/components/dashboard/DashboardShell";
import { useStaffSession } from "@/hooks/useStaffSession";

const baseNavItems = [
  { to: "/staff", icon: CalendarDays, label: "My Bookings", end: true },
  { to: "/staff/schedule", icon: Calendar, label: "Calendar" },
  { to: "/staff/payments", icon: DollarSign, label: "My Payments" },
  { to: "/staff/standalone", icon: ClipboardList, label: "Standalone Assignments", roles: ["Custodial"] },
  { to: "/staff/inventory", icon: Package, label: "Inventory", roles: ["Custodial"] },
];

export default function StaffLayout() {
  const { staffMember, logout } = useStaffSession();
  const navigate = useNavigate();

  // Filter nav items based on staff role
  const navItems = useMemo(() => {
    return baseNavItems.filter(item => {
      // If item has no role restriction, show it to everyone
      if (!item.roles) return true;
      // If item has role restriction, check if staff member's role is included
      return item.roles.includes(staffMember?.role || "");
    });
  }, [staffMember?.role]);

  const handleSignOut = async () => {
    await logout();
    navigate("/staff/login");
  };

  return (
    <DashboardShell
      role="Staff"
      detail={staffMember ? `${staffMember.full_name} (${staffMember.role})` : undefined}
      items={navItems}
      onSignOut={handleSignOut}
    >
      <Outlet />
    </DashboardShell>
  );
}
