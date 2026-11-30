import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@/components/ui/input-otp";
import { Loader2, Mail } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useStaffSession } from "@/hooks/useStaffSession";
import oevLogoIcon from "@/assets/oev-logo-icon.png";
import { safeStaffNext } from "@/lib/staffPortal";

// Staff login with an emailed one-time code (2026-11-30).
// Step 1: email → staff-login-code edge function mails an 8-digit code
//         (only to active staff; the response is the same either way).
// Step 2: code → supabase.auth.verifyOtp. The email's button lands here with
//         ?token_hash=… and signs in without typing the code.

// Must equal Auth "Email OTP length" (8) and STAFF_CODE_LENGTH in
// supabase/functions/_shared/staff-login.ts. 6 here rejected every code.
const CODE_LENGTH = 8;
const HALF = CODE_LENGTH / 2;
const RESEND_SECONDS = 30;
const SLOT_CLASS = "h-11 w-[30px] text-base sm:h-12 sm:w-10 sm:text-lg";

type Step = "email" | "code";

export default function StaffLogin() {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [resendIn, setResendIn] = useState(0);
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

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  /** After verifyOtp succeeds: confirm the account is an active staff member. */
  const finishSignIn = useCallback(async () => {
    let member;
    try {
      member = await refreshSession();
    } catch {
      toast({
        title: "Connection error",
        description: "You're signed in, but we couldn't load your staff profile. Check your connection and reload.",
        variant: "destructive",
      });
      return;
    }
    if (!member) {
      await logout();
      toast({
        title: "Account inactive",
        description: "Your staff account is not active. Please contact an administrator.",
        variant: "destructive",
      });
      setStep("email");
      setCode("");
      return;
    }
    toast({ title: `Welcome, ${member.full_name}!` });
    navigate(next, { replace: true });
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
      setLoading(true);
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
        setLoading(false);
      }
    })();
  }, [searchParams, setSearchParams, toast, finishSignIn]);

  const requestCode = async (target: string) => {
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
    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      toast({ title: "Please enter your email", variant: "destructive" });
      return;
    }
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
    if (value.length !== CODE_LENGTH || loading) return;
    setLoading(true);
    try {
      const { error } = await supabase.auth.verifyOtp({ email, token: value, type: "email" });
      if (error) {
        toast({
          title: "Wrong or expired code",
          description: "Check the latest email we sent you, or ask for a new code.",
          variant: "destructive",
        });
        setCode("");
        return;
      }
      await finishSignIn();
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (resendIn > 0 || loading) return;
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

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary via-primary to-primary/70 p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <img src={oevLogoIcon} alt="Orlando Event Venue" className="h-20 w-auto mx-auto" />
          <CardTitle className="text-2xl">Staff Login</CardTitle>
          <CardDescription>
            {step === "email"
              ? "Enter your staff email and we'll send you a login code"
              : `Enter the ${CODE_LENGTH}-digit code from your email`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {step === "email" ? (
            <form onSubmit={handleEmailSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email Address</Label>
                <Input
                  id="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="your.email@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={loading}
                  autoFocus
                />
              </div>
              <Button type="submit" className="w-full" disabled={loading}>
                {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Send Login Code
              </Button>
            </form>
          ) : (
            <div className="space-y-5">
              <div className="flex items-start gap-3 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
                <Mail className="h-4 w-4 mt-0.5 shrink-0" />
                <p>
                  If <span className="font-medium text-foreground">{email}</span> is on the staff list, a code is on its
                  way. It can take a minute. Check your spam folder too.
                </p>
              </div>
              <div className="flex justify-center">
                <InputOTP
                  maxLength={CODE_LENGTH}
                  value={code}
                  onChange={(value) => setCode(value.replace(/\D/g, ""))}
                  onComplete={verifyCode}
                  disabled={loading}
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
              <Button
                type="button"
                className="w-full"
                disabled={loading || code.length !== CODE_LENGTH}
                onClick={() => verifyCode(code)}
              >
                {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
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
                  disabled={loading}
                >
                  Use a different email
                </button>
                <button
                  type="button"
                  className="text-primary underline-offset-4 hover:underline disabled:opacity-50"
                  onClick={handleResend}
                  disabled={loading || resendIn > 0}
                >
                  {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
                </button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
