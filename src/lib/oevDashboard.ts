// One name for every OEV dashboard (Luis, ClickUp 1dfqjx71353): "OEV <Role>
// Dashboard" on the login card, in the header bar and in the browser tab. Add
// a role here and every screen that takes it gets the same name.
import { useEffect } from "react";

export type DashboardRole = "Admin" | "Staff" | "Lessee";

/** "OEV Staff Dashboard" */
export function dashboardName(role: DashboardRole): string {
  return `OEV ${role} Dashboard`;
}

/** "OEV Staff Dashboard | Orlando Event Venue" */
export function dashboardTabTitle(name: string): string {
  return `${name} | Orlando Event Venue`;
}

/**
 * Browser tab title while a dashboard screen is open. Puts the previous title
 * back on the way out, so "View Site" does not keep the dashboard's name.
 * Call it once per page (the page or its route guard, not both).
 */
export function useDashboardTitle(name: string): void {
  useEffect(() => {
    const previous = document.title;
    document.title = dashboardTabTitle(name);
    return () => {
      document.title = previous;
    };
  }, [name]);
}
