import { useState } from "react";
import EmailCodeLogin, { CODE_LENGTH } from "@/components/auth/EmailCodeLogin";
import RouteRetry from "@/components/auth/RouteRetry";
import { useRoleSignIn } from "@/hooks/useRoleSignIn";
import { APP_HOMES } from "@/lib/appEntry";
import DashboardLoading from "@/components/dashboard/DashboardLoading";
import DashboardLoginShell from "@/components/dashboard/DashboardLoginShell";
import { useDashboardTitle } from "@/lib/oevDashboard";

// /app — front door of the OEV Ops app (iOS shell and phone browser).
// One login: email → 8-digit code. The office account's code goes to the
// business Gmail; staff get theirs. Signed-in accounts skip straight to their
// side (admin wins over staff). It opens either dashboard, so it keeps the
// app's own name instead of "OEV <Role> Dashboard".

const NAME = "OEV Ops";

export default function AppEntry() {
  useDashboardTitle(NAME);
  const [step, setStep] = useState<"email" | "code">("email");
  const { exchanging, finishSignIn, user, isLoading, routeFailed, retry, signOut } = useRoleSignIn(APP_HOMES);

  // Until the session is known and, for an account already signed in, until
  // useRoleSignIn sends it to its side: showing the form there looked like a
  // sign-out on every launch. step "code" is a sign-in in progress (the form
  // stays), and after a failed lookup the retry panel shows.
  if (user ? step === "email" && !routeFailed : isLoading) {
    return <DashboardLoading />;
  }

  return (
    <DashboardLoginShell
      title={NAME}
      subtitle={
        step === "email"
          ? "Sign in with your work email. We'll send you a code."
          : `Enter the ${CODE_LENGTH}-digit code from your email.`
      }
      footer="Orlando Event Venue · team only"
    >
      {routeFailed && user ? (
        <RouteRetry onRetry={retry} onSignOut={signOut} />
      ) : (
        <EmailCodeLogin
          onVerified={finishSignIn}
          busy={exchanging}
          onStepChange={setStep}
          sentHint={(email) => (
            <>
              If <span className="font-medium text-foreground">{email}</span> has access, a code is on its way. Office
              account codes go to the business Gmail.
            </>
          )}
        />
      )}
    </DashboardLoginShell>
  );
}
