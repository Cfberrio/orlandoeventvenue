import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import oevLogoIcon from "@/assets/oev-icon.svg";
import { 
  LayoutDashboard, 
  Calendar, 
  Users,
  Sparkles,
  CalendarDays,
  Menu,
  X,
  LogOut,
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
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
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
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const native = isNativePlatform();
  const items = native ? navItems.filter((item) => APP_NAV.includes(item.to)) : navItems;
  const { signOut, user } = useAuth();

  const handleSignOut = async () => {
    await signOut();
    window.location.href = '/auth';
  };

  return (
    <div className="min-h-screen flex w-full bg-background">
      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div 
          className="fixed inset-0 bg-foreground/50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={cn(
        // UI2-10: the 14-item menu is taller than a small phone; let it scroll.
        "fixed lg:static inset-y-0 left-0 z-50 w-64 bg-card border-r border-border transform transition-transform duration-200 ease-in-out flex flex-col max-h-screen supports-[height:100dvh]:max-h-[100dvh] lg:max-h-none",
        sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
      )}>
        <div className="flex shrink-0 items-center justify-between h-16 px-4 bg-primary border-b border-primary">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src={oevLogoIcon}
              alt="Orlando Event Venue"
              className="h-8 w-8 shrink-0 rounded-md bg-white object-contain p-0.5"
            />
            <h1 className="text-lg font-semibold text-primary-foreground whitespace-nowrap">OEV Admin</h1>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden text-primary-foreground hover:bg-white/10 hover:text-primary-foreground"
            onClick={() => setSidebarOpen(false)}
          >
            <X className="h-5 w-5" />
          </Button>
        </div>
        <nav className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-1">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) => cn(
                "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors",
                isActive 
                  ? "bg-primary text-primary-foreground" 
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              <item.icon className="h-5 w-5" />
              {item.label}
              {item.to === "/admin/leases" && <LeaseRequestsBadge />}
            </NavLink>
          ))}
          {native && (
            <p className="px-3 pt-4 text-xs text-muted-foreground">
              Reports, payroll, staff and pricing are in the web dashboard.
            </p>
          )}
        </nav>
      </aside>

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <header className="h-16 border-b border-border bg-card flex items-center px-4 gap-4">
          <Button 
            variant="ghost" 
            size="icon" 
            className="lg:hidden"
            onClick={() => setSidebarOpen(true)}
          >
            <Menu className="h-5 w-5" />
          </Button>
          <div className="flex-1" />
          <span className="text-sm text-muted-foreground hidden sm:inline">
            {user?.email}
          </span>
          {/* The app has no public site; "/" would only bounce back here. */}
          {!native && (
            <NavLink to="/" className="text-sm text-muted-foreground hover:text-foreground">
              View Site →
            </NavLink>
          )}
          <Button variant="ghost" size="sm" onClick={handleSignOut}>
            <LogOut className="h-4 w-4 mr-2" />
            Sign Out
          </Button>
        </header>

        {/* Page content */}
        <main className="flex-1 p-4 lg:p-6 overflow-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
