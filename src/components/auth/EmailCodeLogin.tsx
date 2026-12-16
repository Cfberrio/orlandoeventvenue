import { useEffect, useState } from "react";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@/components/ui/input-otp";
import { Loader2, Mail } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { EMAIL_REGEX } from "@/lib/utils";
import { CheckField, useCheckFeature } from "@/lib/check-feature";
import { isDemoLogin } from "@/lib/mobile/demo/demoLogin";

// Email → 8-digit code sign-in, shared by /staff/login and /auth (2026-11-30).
// staff-login-code mails the code: to the staff member, or, for the admin
// account, to the business Gmail. The response is the same whether or not the
// email has access, so this screen never says who does.

// Must equal Auth "Email OTP length" (8) and STAFF_CODE_LENGTH in
// supabase/functions/_shared/staff-login.ts. 6 here rejected every code.
export const CODE_LENGTH = 8;
const HALF = CODE_LENGTH / 2;
const RESEND_SECONDS = 30;
const SLOT_CLASS = "h-11 w-[30px] text-base sm:h-12 sm:w-10 sm:text-lg";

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
  sentHint?: (email: string) => React.ReactNode;
  onStepChange?: (step: "email" | "code") => void;
}

export default function EmailCodeLogin({
  onVerified,
  busy = false,
  emailPlaceholder = "your.email@example.com",
  sentHint,
  onStepChange,
}: EmailCodeLoginProps) {
  const [step, setStepState] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const { toast } = useToast();
  const disabled = loading || busy;

  // check feature
  const check = useCheckFeature(
    step === "email"
      ? [{ name: "email", ok: EMAIL_REGEX.test(email.trim()), label: "email", message: "Please enter a valid email address." }]
      : [{ name: "code", ok: code.length === CODE_LENGTH, label: "login code", message: `Please enter the ${CODE_LENGTH}-digit code.` }],
  );

  const setStep = (next: "email" | "code") => {
    check.reset();
    setStepState(next);
    onStepChange?.(next);
  };

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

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

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (disabled) return;
    if (!check.run()) return;
    const normalized = email.trim().toLowerCase();
    setLoading(true);
    try {
      if (await requestCode(normalized)) {
        setEmail(normalized);
        setCode("");
        setStep("code");
        setResendIn(RESEND_SECONDS);
      }
    } finally {
      setLoading(false);
    }
  };

  const verifyCode = async (value: string) => {
    if (value.length !== CODE_LENGTH || disabled) return;
    setLoading(true);
    try {
      const { error } = isDemoLogin(email)
        ? await supabase.auth.signInWithPassword({ email, password: value })
        : await supabase.auth.verifyOtp({ email, token: value, type: "email" });
      if (error) {
        toast({
          title: "Wrong or expired code",
          description: NEWEST_CODE_HINT,
          variant: "destructive",
        });
        setCode("");
        return;
      }
      if ((await onVerified()) === false) {
        setStep("email");
        setCode("");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (resendIn > 0 || disabled) return;
    setLoading(true);
    try {
      if (await requestCode(email)) {
        setCode("");
        setResendIn(RESEND_SECONDS);
        toast({ title: "New code sent", description: "Use the code from the newest email." });
      }
    } finally {
      setLoading(false);
    }
  };

  if (step === "email") {
    return (
      <form noValidate onSubmit={handleEmailSubmit} className="space-y-4">
        <CheckField check={check} name="email" className="space-y-2">
          <Label htmlFor="login-email">Email Address</Label>
          <Input
            id="login-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder={emailPlaceholder}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={disabled}
            autoFocus
          />
        </CheckField>
        <Button type="submit" className="w-full" disabled={disabled}>
          {disabled && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          Send Login Code
        </Button>
      </form>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
        <Mail className="h-4 w-4 mt-0.5 shrink-0" />
        <div className="space-y-1">
          <p>
            {sentHint ? (
              sentHint(email)
            ) : (
              <>
                If <span className="font-medium text-foreground">{email}</span> has access, a code is on its way. It
                can take a minute. Check your spam folder too.
              </>
            )}
          </p>
          <p>{NEWEST_CODE_HINT}</p>
        </div>
      </div>
      <CheckField check={check} name="code">
      <div className="flex justify-center">
        <InputOTP
          maxLength={CODE_LENGTH}
          value={code}
          onChange={(value) => setCode(value.replace(/\D/g, ""))}
          onComplete={verifyCode}
          disabled={disabled}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
        >
          {/* 4 + 4 so 8 boxes fit a 375px phone. */}
          <InputOTPGroup>
            {Array.from({ length: HALF }, (_, i) => (
              <InputOTPSlot key={i} index={i} className={SLOT_CLASS} />
            ))}
          </InputOTPGroup>
          <InputOTPSeparator />
          <InputOTPGroup>
            {Array.from({ length: HALF }, (_, i) => (
              <InputOTPSlot key={HALF + i} index={HALF + i} className={SLOT_CLASS} />
            ))}
          </InputOTPGroup>
        </InputOTP>
      </div>
      </CheckField>
      <Button
        type="button"
        className="w-full"
        disabled={disabled}
        onClick={() => {
          if (!check.run()) return;
          void verifyCode(code);
        }}
      >
        {disabled && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
        Sign In
      </Button>
      <div className="flex items-center justify-between text-sm">
        <button
          type="button"
          className="text-muted-foreground underline-offset-4 hover:underline disabled:opacity-50"
          onClick={() => {
            setStep("email");
            setCode("");
          }}
          disabled={disabled}
        >
          Use a different email
        </button>
        <button
          type="button"
          className="text-primary underline-offset-4 hover:underline disabled:opacity-50"
          onClick={handleResend}
          disabled={disabled || resendIn > 0}
        >
          {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
        </button>
      </div>
    </div>
  );
}
