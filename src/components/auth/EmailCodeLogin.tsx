import { FunctionsHttpError } from "@supabase/supabase-js";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { isDemoLogin } from "@/lib/mobile/demo/demoLogin";
import EmailCodeForm, { type EmailCodeText } from "@/components/auth/EmailCodeForm";

// Email → 8-digit code sign-in for the team, shared by /staff/login, /auth and
// /app (2026-11-30). The form itself is EmailCodeForm.
// staff-login-code mails the code: to the staff member, or, for the admin
// account, to the business Gmail. The response is the same whether or not the
// email has access, so this screen never says who does.

// Must equal Auth "Email OTP length" (8) and STAFF_CODE_LENGTH in
// supabase/functions/_shared/staff-login.ts. 6 here rejected every code.
export const CODE_LENGTH = 8;

export const NEWEST_CODE_HINT = "Asking for a new code cancels the old ones. Use the code from the newest email.";

interface EmailCodeLoginProps {
  /**
   * Runs after verifyOtp succeeded; decides where the account goes. Return
   * false when the account was refused (signed out) to reset the form.
   */
  onVerified: () => Promise<boolean | void>;
  /** Parent is busy (e.g. exchanging an email link); disables the form. */
  busy?: boolean;
  emailPlaceholder?: string;
  /** Shown above the code boxes once a code was requested. */
  sentHint: (email: string) => React.ReactNode;
  onStepChange?: (step: "email" | "code") => void;
}

const TEXT: EmailCodeText = {
  email: "Email Address",
  emailPlaceholder: "your.email@example.com",
  badEmail: "Please enter a valid email address.",
  emailLabel: "email",
  send: "Send Login Code",
  badCode: `Please enter the ${CODE_LENGTH}-digit code.`,
  codeLabel: "login code",
  signIn: "Sign In",
  otherEmail: "Use a different email",
  resend: "Resend code",
  resendIn: (seconds) => `Resend code in ${seconds}s`,
};

export default function EmailCodeLogin({ onVerified, busy, emailPlaceholder, sentHint, onStepChange }: EmailCodeLoginProps) {
  const { toast } = useToast();

  const requestCode = async (target: string) => {
    // App Review accounts use a fixed code; there is no email to send.
    if (isDemoLogin(target)) return true;
    const { error } = await supabase.functions.invoke("staff-login-code", { body: { email: target } });
    if (!error) return true;

    let status: number | undefined;
    if (error instanceof FunctionsHttpError) status = error.context?.status;
    toast(
      status === 429
        ? {
            title: "Too many attempts",
            description: "Please wait a few minutes before asking for another code.",
            variant: "destructive",
          }
        : status === 400
          ? { title: "Check your email", description: "That email address doesn't look right.", variant: "destructive" }
          : {
              title: "Could not send the code",
              description: "Please check your connection and try again. If it keeps failing, contact an administrator.",
              variant: "destructive",
            },
    );
    return false;
  };

  const verifyCode = async (email: string, code: string) => {
    const { error } = isDemoLogin(email)
      ? await supabase.auth.signInWithPassword({ email, password: code })
      : await supabase.auth.verifyOtp({ email, token: code, type: "email" });
    if (error) {
      toast({
        title: "Wrong or expired code",
        description: NEWEST_CODE_HINT,
        variant: "destructive",
      });
      return "wrong" as const;
    }
    return (await onVerified()) === false ? ("restart" as const) : ("ok" as const);
  };

  return (
    <EmailCodeForm
      codeLength={CODE_LENGTH}
      text={emailPlaceholder ? { ...TEXT, emailPlaceholder } : TEXT}
      busy={busy}
      sentHint={(email) => (
        <>
          <p>{sentHint(email)}</p>
          <p>{NEWEST_CODE_HINT}</p>
        </>
      )}
      onSend={async (email, resend) => {
        const sent = await requestCode(email);
        if (sent && resend) toast({ title: "New code sent", description: "Use the code from the newest email." });
        return sent;
      }}
      onVerify={verifyCode}
      onStepChange={onStepChange}
    />
  );
}
