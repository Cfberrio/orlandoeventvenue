import { useState, useEffect, useCallback, createContext, useContext, ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { oevPush } from "@/lib/mobile/oevPush";

// Staff portal session (2026-11-30): a real Supabase Auth session obtained
// with an emailed one-time code (see StaffLogin + the staff-login-code edge
// function), resolved to the staff_members row linked through user_id.
// The old localStorage "staff_session" object is no longer trusted.

const LEGACY_STORAGE_KEY = "staff_session";

export interface StaffMember {
  id: string;
  full_name: string;
  email: string;
  role: string;
  logged_in_at: string;
}

interface StaffSessionContextType {
  staffMember: StaffMember | null;
  isLoading: boolean;
  logout: () => Promise<void>;
  /** Re-reads the auth session; resolves the staff member (null when not staff), rejects on a lookup error. */
  refreshSession: () => Promise<StaffMember | null>;
}

const StaffSessionContext = createContext<StaffSessionContextType | undefined>(undefined);

async function resolveStaffMember(session: Session | null): Promise<StaffMember | null> {
  if (!session?.user) return null;
  const { data, error } = await supabase
    .from("staff_members")
    .select("id, full_name, email, role, is_active")
    .eq("user_id", session.user.id)
    .eq("is_active", true)
    .maybeSingle();
  // Throw, don't return null: a network error is not "not staff", and the
  // login page must not sign someone out over a dropped connection.
  if (error) throw error;
  if (!data) return null;
  return {
    id: data.id,
    full_name: data.full_name,
    email: data.email,
    role: data.role,
    logged_in_at: session.user.last_sign_in_at ?? new Date().toISOString(),
  };
}

export function StaffSessionProvider({ children }: { children: ReactNode }) {
  const [staffMember, setStaffMember] = useState<StaffMember | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // silent: re-resolve without flipping isLoading, so StaffProtectedRoute
  // does not swap the page for a spinner on background auth events.
  const load = useCallback(async (session: Session | null, silent = false): Promise<StaffMember | null> => {
    if (!silent) setIsLoading(true);
    try {
      const member = await resolveStaffMember(session);
      setStaffMember(member);
      return member;
    } catch (err) {
      console.error("Error resolving staff member:", err);
      // Background refresh: keep whoever is signed in. Explicit refresh: let the caller decide.
      if (silent) return null;
      setStaffMember(null);
      throw err;
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, []);

  const refreshSession = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    return load(data.session);
  }, [load]);

  const logout = useCallback(async () => {
    // OEV Ops app: retire this phone's push token while the session still
    // exists. No-op on the website.
    await oevPush.retirePushForSignOut();
    // Session first, staff member second: clearing the member sends the portal
    // to the sign-in page, which would find the session still alive and start
    // signing the same account back in ("Connection error" on the way out).
    try {
      // local: end this device's session only (default "global" would also
      // sign the account out on every other device).
      await supabase.auth.signOut({ scope: "local" });
    } finally {
      setStaffMember(null);
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      // storage unavailable (private mode) — nothing to clean
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      // INITIAL_SESSION is handled by refreshSession below; a token refresh or
      // profile update does not change who the staff member is.
      if (event === "INITIAL_SESSION" || event === "TOKEN_REFRESHED" || event === "USER_UPDATED") return;
      // Defer the query: calling supabase inside this callback can deadlock.
      setTimeout(() => {
        void load(session, true);
      }, 0);
    });

    refreshSession().catch(() => {
      // already logged in load(); StaffProtectedRoute sends them to login
    });
    return () => subscription.unsubscribe();
  }, [load, refreshSession]);

  return (
    <StaffSessionContext.Provider value={{ staffMember, isLoading, logout, refreshSession }}>
      {children}
    </StaffSessionContext.Provider>
  );
}

export function useStaffSession() {
  const context = useContext(StaffSessionContext);
  if (context === undefined) {
    throw new Error("useStaffSession must be used within a StaffSessionProvider");
  }
  return context;
}
