import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useStaffSession } from "@/hooks/useStaffSession";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { resolveAppRole, ROLE_HOME, type AppRole } from "@/lib/appEntry";

// Shared by /auth and /app (OEV Ops, phases 2–3): after any sign-in, send the
// account to its side (admin wins over staff) and sign out an account with no
// access. Also exchanges the email button's ?token_hash= for a session.

/** `homes` must be a module-level constant: a new object each render re-runs the routing. */
export function useRoleSignIn(homes: Record<AppRole, string> = ROLE_HOME) {
  const [exchanging, setExchanging] = useState(false);
  // The role lookup failed (connection): the account stays signed in and the
  // page offers "Try again" instead of a code screen whose code is spent.
  const [routeFailed, setRouteFailed] = useState(false);
  const { signOut, user, isLoading } = useAuth();
  const { refreshSession: refreshStaffSession } = useStaffSession();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const tokenHandled = useRef(false);
  const routing = useRef<Promise<boolean> | null>(null);

  /**
   * Resolves false when the account was refused (signed out). The auth
   * listener and the sign-in handler can both call it; the second caller
   * shares the first call's answer.
   */
  const routeByRole = useCallback(
    (userId: string): Promise<boolean> => {
      if (routing.current) return routing.current;
      const run = (async () => {
        setRouteFailed(false);
        try {
          const role = await resolveAppRole(userId);
          // Load the staff profile first, or the portal guard sees no staff
          // member yet and bounces to /staff/login.
          if (role === "staff") await refreshStaffSession();
          if (role) {
            navigate(homes[role], { replace: true });
            return true;
          }
          await signOut();
          toast({
            title: "No access",
            description: "This account doesn't have access to the dashboard or the staff portal.",
            variant: "destructive",
          });
          return false;
        } catch {
          setRouteFailed(true);
          toast({
            title: "Connection error",
            description: "You're signed in, but we couldn't load your account. Check your connection and try again.",
            variant: "destructive",
          });
          return true;
        } finally {
          routing.current = null;
        }
      })();
      routing.current = run;
      return run;
    },
    [navigate, signOut, toast, refreshStaffSession, homes],
  );

  // Already signed in → their side of the app. After a failure, only the
  // "Try again" button retries (no toast loop).
  useEffect(() => {
    if (!isLoading && user && !exchanging && !routeFailed) void routeByRole(user.id);
  }, [user, isLoading, exchanging, routeFailed, routeByRole]);

  // Signed out (e.g. from the retry panel): a fresh sign-in starts clean.
  useEffect(() => {
    if (!user) setRouteFailed(false);
  }, [user]);

  const retry = useCallback(() => {
    if (user) void routeByRole(user.id);
  }, [user, routeByRole]);

  /** For EmailCodeLogin's onVerified and the password form. */
  const finishSignIn = useCallback(async (): Promise<boolean> => {
    const { data } = await supabase.auth.getSession();
    return data.session ? routeByRole(data.session.user.id) : false;
  }, [routeByRole]);

  // Email button: ?token_hash=…
  useEffect(() => {
    const tokenHash = searchParams.get("token_hash");
    if (!tokenHash || tokenHandled.current) return;
    tokenHandled.current = true;
    const cleaned = new URLSearchParams(searchParams);
    cleaned.delete("token_hash");
    setSearchParams(cleaned, { replace: true });

    (async () => {
      setExchanging(true);
      try {
        const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "email" });
        if (error) {
          toast({
            title: "Link expired",
            description: "This sign-in link is no longer valid. Enter your email to get a new code.",
            variant: "destructive",
          });
          return;
        }
        await finishSignIn();
      } finally {
        setExchanging(false);
      }
    })();
  }, [searchParams, setSearchParams, toast, finishSignIn]);

  return { exchanging, finishSignIn, user, isLoading, routeFailed, retry, signOut };
}
