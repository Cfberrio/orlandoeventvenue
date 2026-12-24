import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@/components/ui/input-otp";
import { Loader2, Mail } from "lucide-react";
import { EMAIL_REGEX } from "@/lib/utils";
import { CheckField, useCheckFeature } from "@/lib/check-feature";

// The email → code form every OEV login shows (Admin, Staff, Lessee, the app;
// ClickUp 1dfqjx71353). It only draws the form and keeps its steps: who sends
// the code and who checks it belongs to the caller (EmailCodeLogin for the
// team's accounts, LesseeDashboard for lessees).

const RESEND_SECONDS = 30;

export interface EmailCodeText {
  email: string;
  emailPlaceholder: string;
  badEmail: string;
  emailLabel: string;
  send: string;
  badCode: string;
  codeLabel: string;
  signIn: string;
  otherEmail: string;
  resend: string;
  resendIn: (seconds: number) => string;
}

interface EmailCodeFormProps {
  codeLength: number;
  text: EmailCodeText;
  /** Parent is busy (e.g. exchanging an email link); disables the form. */
  busy?: boolean;
  /** Above the code boxes, once a code was requested. */
  sentHint: (email: string) => ReactNode;
  /** Message from the server, shown above the button. */
  error?: string | null;
  /** Asks for a code. True when one is on its way. */
  onSend: (email: string, resend: boolean) => Promise<boolean>;
  /**
   * Checks the code. "wrong" clears the boxes, "restart" goes back to the
   * email step (the account was refused), "ok" leaves the form as it is.
   */
  onVerify: (email: string, code: string) => Promise<"ok" | "wrong" | "restart">;
  onStepChange?: (step: "email" | "code") => void;
}

export default function EmailCodeForm({
  codeLength,
  text,
  busy = false,
  sentHint,
  error,
  onSend,
  onVerify,
  onStepChange,
}: EmailCodeFormProps) {
  const [step, setStepState] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const disabled = loading || busy;

  // check feature
  const check = useCheckFeature(
    step === "email"
      ? [{ name: "email", ok: EMAIL_REGEX.test(email.trim()), label: text.emailLabel, message: text.badEmail }]
      : [{ name: "code", ok: code.length === codeLength, label: text.codeLabel, message: text.badCode }],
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

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (disabled) return;
    if (!check.run()) return;
    const normalized = email.trim().toLowerCase();
    setLoading(true);
    try {
      if (await onSend(normalized, false)) {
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
    if (value.length !== codeLength || disabled) return;
    setLoading(true);
    try {
      const result = await onVerify(email, value);
      if (result === "ok") return;
      setCode("");
      if (result === "restart") setStep("email");
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (resendIn > 0 || disabled) return;
    setLoading(true);
    try {
      if (await onSend(email, true)) {
        setCode("");
        setResendIn(RESEND_SECONDS);
      }
    } finally {
      setLoading(false);
    }
  };

  const serverError = error && (
    <p className="text-sm text-red-700" role="alert">
      {error}
    </p>
  );

  if (step === "email") {
    return (
      <form noValidate onSubmit={handleEmailSubmit} className="space-y-4">
        <CheckField check={check} name="email" className="space-y-2">
          <Label htmlFor="login-email">{text.email}</Label>
          <Input
            id="login-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder={text.emailPlaceholder}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={disabled}
            autoFocus
          />
        </CheckField>
        {serverError}
        <Button type="submit" className="w-full" disabled={disabled}>
          {disabled && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          {text.send}
        </Button>
      </form>
    );
  }

  // Two halves so 8 boxes fit a 375px phone; 6 boxes fit in one group.
  const split = codeLength > 6;
  const slotClass = split ? "h-11 w-[30px] text-base sm:h-12 sm:w-10 sm:text-lg" : "h-12 w-11 text-lg";
  const half = split ? codeLength / 2 : codeLength;
  const slots = (from: number, to: number) => (
    <InputOTPGroup>
      {Array.from({ length: to - from }, (_, i) => (
        <InputOTPSlot key={from + i} index={from + i} className={slotClass} />
      ))}
    </InputOTPGroup>
  );

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
        <Mail className="h-4 w-4 mt-0.5 shrink-0" />
        <div className="space-y-1">{sentHint(email)}</div>
      </div>
      <CheckField check={check} name="code">
        <div className="flex justify-center">
          <InputOTP
            maxLength={codeLength}
            value={code}
            onChange={(value) => setCode(value.replace(/\D/g, ""))}
            onComplete={verifyCode}
            disabled={disabled}
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label={text.codeLabel}
            autoFocus
          >
            {slots(0, half)}
            {split && <InputOTPSeparator />}
            {split && slots(half, codeLength)}
          </InputOTP>
        </div>
      </CheckField>
      {serverError}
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
        {text.signIn}
      </Button>
      <div className="flex items-center justify-between text-sm">
        <button
          type="button"
          data-native-back
          className="text-muted-foreground underline-offset-4 hover:underline disabled:opacity-50"
          onClick={() => {
            setStep("email");
            setCode("");
          }}
          disabled={disabled}
        >
          {text.otherEmail}
        </button>
        <button
          type="button"
          className="text-primary underline-offset-4 hover:underline disabled:opacity-50"
          onClick={handleResend}
          disabled={disabled || resendIn > 0}
        >
          {resendIn > 0 ? text.resendIn(resendIn) : text.resend}
        </button>
      </div>
    </div>
  );
}
