import { NavLink, Outlet } from "react-router-dom";
import { 
  LayoutDashboard, 
  Calendar, 
  Users,
  Sparkles,
  CalendarDays,
  Package,
  Tag,
  DollarSign,
  Wallet,
  FileText,
  BarChart3,
  Settings,
  FileEdit,
  IdCard,
  KanbanSquare,
  KeyRound
} from "lucide-react";
import DashboardShell from "@/components/dashboard/DashboardShell";
import { useAuth } from "@/hooks/useAuth";
import { isNativePlatform } from "@/lib/mobile/platform";
import { useLeasePendingRequests } from "@/hooks/useLeases";

/** Pending lessee requests (socials, holidays, hours) waiting for a decision. */
function LeaseRequestsBadge() {
  const { data } = useLeasePendingRequests();
  const total = Object.values(data ?? {}).reduce((sum, n) => sum + n, 0);
  if (!total) return null;
  return (
    <span
      className="ml-auto rounded-full bg-amber-500 px-2 py-0.5 text-xs font-semibold text-white"
      title={`${total} lessee request${total === 1 ? "" : "s"} waiting for approval`}
    >
      {total}
    </span>
  );
}

const navItems = [
  { to: "/admin/dashboard", icon: LayoutDashboard, label: "Dashboard" },
  { to: "/admin/pipeline", icon: KanbanSquare, label: "Pipeline" },
  { to: "/admin/bookings", icon: CalendarDays, label: "Bookings" },
  { to: "/admin/schedule", icon: Calendar, label: "Schedule" },
  { to: "/admin/staff", icon: Users, label: "Staff" },
  { to: "/admin/reports", icon: DollarSign, label: "Reports" },
  { to: "/admin/payroll", icon: Wallet, label: "Payroll" },
  { to: "/admin/cleaning", icon: Sparkles, label: "Cleaning" },
  { to: "/admin/inventory", icon: Package, label: "Inventory" },
  { to: "/admin/discounts", icon: Tag, label: "Discounts" },
  { to: "/admin/invoices", icon: FileText, label: "Invoices" },
  { to: "/admin/leases", icon: KeyRound, label: "Leases" },
  { to: "/admin/analytics", icon: BarChart3, label: "Analytics" },
  { to: "/admin/pricing", icon: Settings, label: "Pricing" },
  { to: "/admin/page-content", icon: FileEdit, label: "Page Content" },
  { to: "/admin/driver-licenses", icon: IdCard, label: "Driver's Licenses" },
];

// OEV Ops app v1 (decided 2026-11-30): the phone carries the daily work; the
// rest of the dashboard is for the web.
const APP_NAV = ["/admin/pipeline", "/admin/bookings", "/admin/schedule", "/admin/invoices", "/admin/discounts"];

export default function AdminLayout() {
  const native = isNativePlatform();
  const visible = native ? navItems.filter((item) => APP_NAV.includes(item.to)) : navItems;
  const items = visible.map((item) => (item.to === "/admin/leases" ? { ...item, badge: <LeaseRequestsBadge /> } : item));
  const { signOut, user } = useAuth();

  const handleSignOut = async () => {
    await signOut();
    window.location.href = '/auth';
  };

  return (
    <DashboardShell
      role="Admin"
      detail={user?.email}
      items={items}
      onSignOut={handleSignOut}
      // The app has no public site; "/" would only bounce back here.
      actions={
        !native && (
          <NavLink to="/" className="hidden sm:inline text-sm text-primary-foreground hover:underline underline-offset-4">
            View Site →
          </NavLink>
        )
      }
      menuFooter={
        native ? (
          <p className="px-3 pt-4 text-xs text-muted-foreground">
            Reports, payroll, staff and pricing are in the web dashboard.
          </p>
        ) : (
          <NavLink to="/" className="sm:hidden block px-3 pt-4 text-sm text-muted-foreground hover:text-foreground">
            View Site →
          </NavLink>
        )
      }
    >
      <Outlet />
    </DashboardShell>
  );
}
