import { Navigate, useLocation } from "react-router-dom";
import { useStaffSession } from "@/hooks/useStaffSession";
import DashboardLoading from "@/components/dashboard/DashboardLoading";
import { dashboardName, useDashboardTitle } from "@/lib/oevDashboard";

interface StaffProtectedRouteProps {
  children: React.ReactNode;
}

export default function StaffProtectedRoute({ children }: StaffProtectedRouteProps) {
  const { staffMember, isLoading } = useStaffSession();
  useDashboardTitle(dashboardName("Staff"));
  const location = useLocation();

  if (isLoading) {
    return <DashboardLoading />;
  }

  if (!staffMember) {
    // ST2-14: come back to the page the email linked to after signing in.
    const next = `${location.pathname}${location.search}`;
    return <Navigate to={`/staff/login?next=${encodeURIComponent(next)}`} replace />;
  }

  return <>{children}</>;
}
