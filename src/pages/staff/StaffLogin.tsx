import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useStaffSession } from "@/hooks/useStaffSession";
import DashboardLoginShell from "@/components/dashboard/DashboardLoginShell";
import { dashboardName, useDashboardTitle } from "@/lib/oevDashboard";
import { safeStaffNext } from "@/lib/staffPortal";
import { resolveAppRole, ROLE_HOME } from "@/lib/appEntry";
import EmailCodeLogin, { CODE_LENGTH } from "@/components/auth/EmailCodeLogin";

// Staff login with an emailed one-time code (2026-11-30).
// Step 1: email → staff-login-code edge function mails an 8-digit code
//         (the response is the same whether or not the email has access).
// Step 2: code → supabase.auth.verifyOtp. The email's button lands here with
//         ?token_hash=… and signs in without typing the code.
// One login (phase 2): the office account typed here opens the dashboard.

const NAME = dashboardName("Staff");

export default function StaffLogin() {
  useDashboardTitle(NAME);
  const [step, setStep] = useState<"email" | "code">("email");
  const [exchanging, setExchanging] = useState(false);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const { staffMember, isLoading: sessionLoading, refreshSession, logout } = useStaffSession();
  const tokenHandled = useRef(false);

  const next = safeStaffNext(searchParams.get("next"));

  // Already signed in as staff → straight to the portal.
  useEffect(() => {
    if (!sessionLoading && staffMember) navigate(next, { replace: true });
  }, [sessionLoading, staffMember, navigate, next]);

  /** After verifyOtp succeeds: admin → dashboard, staff → portal, else sign out. */
  const finishSignIn = useCallback(async (): Promise<boolean> => {
    const connectionError = () =>
      toast({
        title: "Connection error",
        description: "You're signed in, but we couldn't load your profile. Check your connection and reload.",
        variant: "destructive",
      });

    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user.id;
    let role;
    try {
      role = userId ? await resolveAppRole(userId) : null;
    } catch {
      connectionError();
      return true;
    }

    if (role === "admin") {
      navigate(ROLE_HOME.admin, { replace: true });
      return true;
    }

    let member;
    try {
      member = role === "staff" ? await refreshSession() : null;
    } catch {
      connectionError();
      return true;
    }
    if (!member) {
      await logout();
      toast({
        title: "Account inactive",
        description: "Your staff account is not active. Please contact an administrator.",
        variant: "destructive",
      });
      return false;
    }
    toast({ title: `Welcome, ${member.full_name}!` });
    navigate(next, { replace: true });
    return true;
  }, [refreshSession, logout, toast, navigate, next]);

  // Email button: /staff/login?token_hash=…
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

  return (
    <DashboardLoginShell
      title={NAME}
      subtitle={
        step === "email"
          ? "Enter your staff email and we'll send you a login code"
          : `Enter the ${CODE_LENGTH}-digit code from your email`
      }
    >
      <EmailCodeLogin
        onVerified={finishSignIn}
        busy={exchanging}
        onStepChange={setStep}
        sentHint={(email) => (
          <>
            If <span className="font-medium text-foreground">{email}</span> is on the staff list, a code is on its way.
            It can take a minute. Check your spam folder too.
          </>
        )}
      />
    </DashboardLoginShell>
  );
}
