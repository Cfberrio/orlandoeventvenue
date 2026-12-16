import { useState } from "react";
import { Loader2 } from "lucide-react";
import EmailCodeLogin, { CODE_LENGTH } from "@/components/auth/EmailCodeLogin";
import RouteRetry from "@/components/auth/RouteRetry";
import { useRoleSignIn } from "@/hooks/useRoleSignIn";
import { APP_HOMES } from "@/lib/appEntry";
import oevLogoIcon from "@/assets/oev-icon.svg";

// /app — front door of the OEV Ops app (iOS shell and phone browser).
// One login: email → 8-digit code. The office account's code goes to the
// business Gmail; staff get theirs. Signed-in accounts skip straight to their
// side (admin wins over staff).

export default function AppEntry() {
  const [step, setStep] = useState<"email" | "code">("email");
  const { exchanging, finishSignIn, user, isLoading, routeFailed, retry, signOut } = useRoleSignIn(APP_HOMES);

  // Until the session is known and, for an account already signed in, until
  // useRoleSignIn sends it to its side: showing the form there looked like a
  // sign-out on every launch. step "code" is a sign-in in progress (the form
  // stays), and after a failed lookup the retry panel shows.
  if (user ? step === "email" && !routeFailed : isLoading) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" aria-label="Loading" />
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] flex flex-col bg-gradient-to-br from-primary via-primary to-primary/70 px-5 pb-[max(env(safe-area-inset-bottom),1.25rem)] pt-[max(env(safe-area-inset-top),1.25rem)]">
      <div className="flex-1 flex flex-col justify-center w-full max-w-sm mx-auto">
        <div className="text-center mb-8 text-primary-foreground">
          <img src={oevLogoIcon} alt="" className="h-20 w-auto mx-auto mb-4 brightness-0 invert" />
          <h1 className="text-3xl font-semibold tracking-tight">OEV Ops</h1>
          <p className="mt-2 text-sm opacity-80">
            {step === "email"
              ? "Sign in with your work email. We'll send you a code."
              : `Enter the ${CODE_LENGTH}-digit code from your email.`}
          </p>
        </div>
        <div className="rounded-2xl bg-card text-card-foreground p-5 shadow-xl">
          {routeFailed && user ? (
            <RouteRetry onRetry={retry} onSignOut={signOut} />
          ) : (
            <EmailCodeLogin
              onVerified={finishSignIn}
              busy={exchanging}
              onStepChange={setStep}
              sentHint={(email) => (
                <>
                  If <span className="font-medium text-foreground">{email}</span> has access, a code is on its way.
                  Office account codes go to the business Gmail.
                </>
              )}
            />
          )}
        </div>
      </div>
      <p className="text-center text-xs text-primary-foreground/70 mt-6">Orlando Event Venue · team only</p>
    </div>
  );
}
