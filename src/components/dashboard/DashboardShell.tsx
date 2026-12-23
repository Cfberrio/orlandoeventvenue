import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { Menu, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { dashboardName, type DashboardRole } from "@/lib/oevDashboard";
import DashboardHeader, { DashboardBrand, ON_BAR } from "./DashboardHeader";

export interface DashboardNavItem {
  to: string;
  icon: LucideIcon;
  label: string;
  end?: boolean;
  badge?: ReactNode;
}

/**
 * Header bar + side menu for the dashboards with several pages (Admin and
 * Staff). The Lessee Dashboard is one page, so it uses DashboardHeader alone.
 */
export default function DashboardShell({
  role,
  detail,
  items,
  actions,
  menuFooter,
  onSignOut,
  children,
}: {
  role: DashboardRole;
  detail?: ReactNode;
  items: DashboardNavItem[];
  actions?: ReactNode;
  /** Under the menu items. */
  menuFooter?: ReactNode;
  onSignOut: () => void | Promise<void>;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const name = dashboardName(role);
  const close = () => setMenuOpen(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  return (
    <div className="min-h-screen flex flex-col w-full bg-background">
      <DashboardHeader
        name={name}
        detail={detail}
        actions={actions}
        onSignOut={onSignOut}
        menu={
          <Button
            variant="ghost"
            size="icon"
            className={cn(ON_BAR, "lg:hidden -ml-2 shrink-0")}
            aria-label="Open menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          >
            <Menu className="h-5 w-5" />
          </Button>
        }
      />

      {menuOpen && <div className="fixed inset-0 bg-foreground/50 z-40 lg:hidden" onClick={close} />}

      <div className="flex-1 flex min-w-0">
        {/* A long menu is taller than a small phone, so it scrolls (UI2-10).
            Closed on a phone it is also invisible, so Tab skips it. */}
        <aside
          className={cn(
            "fixed inset-y-0 left-0 z-50 w-64 shrink-0 bg-card border-r border-border flex flex-col max-h-screen supports-[height:100dvh]:max-h-[100dvh]",
            "transform transition-[transform,visibility] duration-200 ease-in-out",
            "lg:static lg:z-auto lg:max-h-none lg:translate-x-0 lg:visible",
            menuOpen ? "translate-x-0 visible" : "-translate-x-full invisible",
          )}
        >
          <div className="lg:hidden flex shrink-0 items-center justify-between h-16 px-4 bg-primary">
            <DashboardBrand name={name} as="div" />
            <Button variant="ghost" size="icon" className={cn(ON_BAR, "-mr-2")} aria-label="Close menu" onClick={close}>
              <X className="h-5 w-5" />
            </Button>
          </div>
          <nav className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-1">
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={close}
                className={({ isActive }) =>
                  cn(
                    "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors",
                    isActive
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )
                }
              >
                <item.icon className="h-5 w-5" />
                {item.label}
                {item.badge}
              </NavLink>
            ))}
            {menuFooter}
          </nav>
        </aside>

        <main className="flex-1 min-w-0 p-4 lg:p-6 overflow-auto">{children}</main>
      </div>
    </div>
  );
}
