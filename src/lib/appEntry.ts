// One login for the office and staff (OEV Ops, phase 2 — 2026-11-30).
// After a code (or password) sign-in, which side of the app does this account
// open? Same rule as DR's decideAppRole: admin wins over staff.

import { supabase } from "@/integrations/supabase/client";

export type AppRole = "admin" | "staff";

/**
 * What the sign-in found for one auth user. A lookup that failed is not an
 * answer: probeAppRole throws instead, so "no access" is never shown for a
 * dropped connection.
 */
export interface RoleProbe {
  admin: boolean;
  staff: boolean;
}

export function decideAppRole(probe: RoleProbe): AppRole | null {
  if (probe.admin) return "admin";
  if (probe.staff) return "staff";
  return null;
}

/** Landing page per role on the web. */
export const ROLE_HOME: Record<AppRole, string> = {
  admin: "/admin/dashboard",
  staff: "/staff",
};

export async function probeAppRole(userId: string): Promise<RoleProbe> {
  // admin = user_roles 'admin' only. Not is_admin_or_staff(): the 'staff' role
  // in user_roles is never granted (it carries write access on bookings).
  const [adminRes, staffRes] = await Promise.all([
    supabase.rpc("has_role", { _user_id: userId, _role: "admin" }),
    supabase.from("staff_members").select("id").eq("user_id", userId).eq("is_active", true).maybeSingle(),
  ]);
  if (adminRes.error) throw adminRes.error;
  if (staffRes.error) throw staffRes.error;
  return { admin: adminRes.data === true, staff: !!staffRes.data };
}

/** Role of the signed-in user, or null for an account with no access. */
export async function resolveAppRole(userId: string): Promise<AppRole | null> {
  return decideAppRole(await probeAppRole(userId));
}

/** Where each role lands from /app. The admin mobile view (phase 4) replaces the dashboard here. */
export const APP_ENTRY_PATH = "/app";
export const APP_HOMES: Record<AppRole, string> = {
  admin: "/admin/dashboard",
  staff: "/staff",
};
