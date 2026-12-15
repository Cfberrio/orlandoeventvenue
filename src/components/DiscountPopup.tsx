import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription } from
"@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, CheckCircle2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { EMAIL_REGEX, formatPhoneNumber, isValidPhone } from "@/lib/utils";
import { randomUuid } from "@/lib/tracking/core";
import { trackPopupLead } from "@/lib/tracking/funnel";
import { getConsent, onConsentChange } from "@/lib/tracking/consent";
import { orlandoToday } from "@/lib/orlandoDay";
import { CheckField, CheckSummary, useCheckFeature } from "@/lib/check-feature";

const POPUP_DELAY_MS = 5000;
// New key so visitors who dismissed the old $100 popup still see the kit offer once.
const LOCAL_STORAGE_KEY = "popup_kit_shown";
const COUPON_CODE = "PLAN50";
const CONSENT_TEXT =
  "I agree to receive booking-related and promotional SMS & emails from Orlando Event Venue. Msg & data rates may apply. Reply STOP to opt out.";
// Field problems are shown inline before this can fire, so a failure here is on
// our side: the copy must not send the guest back to re-check correct fields.
const SUBMIT_ERROR_TOAST = {
  title: "We could not submit your information.",
  description: "Something went wrong on our end. Please try again, or call or text 407 974 5979.",
  variant: "destructive" as const,
};

export default function DiscountPopup() {
  const [isOpen, setIsOpen] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const { toast } = useToast();

  // Orlando date: the UTC date is already tomorrow after ~7 pm ET (UI2-14).
  const todayISO = orlandoToday();

  // check feature
  const check = useCheckFeature([
    { name: "firstName", ok: !!firstName.trim(), label: "first name", message: "Please enter your first name." },
    { name: "email", ok: EMAIL_REGEX.test(email.trim()), label: "email", message: "Please enter a valid email address." },
    { name: "phone", ok: isValidPhone(phone), label: "mobile phone", message: "Please enter a valid mobile phone number." },
    { name: "eventDate", ok: !!eventDate && eventDate >= todayISO, label: "event date", message: "Please choose a future event date." },
    { name: "consent", ok: consent, label: "consent", message: "Please agree to receive booking and promotional messages." },
  ]);

  useEffect(() => {
    const alreadyShown = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (alreadyShown) return;

    // UI2-2: while the cookie banner is still waiting for an answer it sits on
    // top of this modal, covers its fields and can't be tapped. Start the
    // 5 s clock only once consent is decided.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startTimer = () => {
      if (timer) return;
      timer = setTimeout(() => setIsOpen(true), POPUP_DELAY_MS);
    };

    let unsubscribe: (() => void) | undefined;
    if (getConsent()) {
      startTimer();
    } else {
      unsubscribe = onConsentChange(() => startTimer());
    }

    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe?.();
    };
  }, []);

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open);
    if (open) check.reset();
    if (!open) {
      localStorage.setItem(LOCAL_STORAGE_KEY, "true");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!check.run()) return;

    setSubmitting(true);

    const syncToGhl = () => {
      supabase.functions
        .invoke("send-popup-lead", {
          body: {
            fullName: firstName.trim(),
            email: email.trim().toLowerCase(),
            phone: phone.trim(),
            eventDate,
          },
        })
        .then(({ error }) => {
          if (error) console.error("GHL popup lead error:", error);
        });
    };

    try {
      // The id is minted here because anon cannot read popup_leads back: it
      // holds guest PII, so there is no anon SELECT policy, and chaining
      // `.select()` onto this insert fails the whole write with 42501. That
      // took the popup down for 63 days (Sep-Nov 2026). Do not add it back.
      // track-event still refuses a Lead unless the row it names really exists,
      // so a forged id cannot write into the ad account.
      const leadId = randomUuid();

      const { error: insertError } = await supabase.
      from("popup_leads" as any).
      insert({
        ...(leadId ? { id: leadId } : {}),
        full_name: firstName.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        preferred_event_date: eventDate,
        coupon_code: COUPON_CODE,
        consent_given: true,
        consent_text: CONSENT_TEXT,
        lead_source: "website_popup"
      });

      // Handle unique constraint violation (duplicate email).
      // Decision: still sync to GHL so the contact stays current, but do NOT
      // re-send email #1 or restart the sequence for a returning visitor.
      if (insertError) {
        const pgCode = (insertError as any)?.code;
        if (pgCode === "23505") {
          toast({ title: "You're already on the list! Check your email for your Event Planning Kit and $50 OFF code." });
          syncToGhl();
          setSubmitted(true);
          localStorage.setItem(LOCAL_STORAGE_KEY, "true");
          return;
        }
        console.error("Error saving lead:", insertError);
        toast(SUBMIT_ERROR_TOAST);
        return;
      }

      // Meta Lead — only for a genuinely new lead. The 23505 branch above
      // returns early, so a returning visitor re-submitting the same email
      // correctly reports no new Lead rather than inflating the metric.
      if (leadId) trackPopupLead(leadId, email.trim().toLowerCase());

      // Send to GHL with tag "popup" (fire-and-forget)
      syncToGhl();

      // Send Email 1 immediately (fire-and-forget, don't block the UI).
      // The function reads name, address and coupon from the popup_leads row
      // and claims the send once; it never trusts those fields from here.
      // Without a lead id (no secure random source) it resolves the fresh
      // row by address instead.
      supabase.functions.
      invoke("send-discount-email", {
        body: leadId ?
        { lead_id: leadId, email_number: 1 } :
        { email: email.trim().toLowerCase(), email_number: 1 }
      }).
      then(({ error: emailError }) => {
        if (emailError) {
          console.error("Error sending kit email #1:", emailError);
        }
      });

      setSubmitted(true);
      localStorage.setItem(LOCAL_STORAGE_KEY, "true");
    } catch (error) {
      console.error("Kit popup submit error:", error);
      toast(SUBMIT_ERROR_TOAST);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md bg-card border-border max-h-[90vh] supports-[height:100dvh]:max-h-[90dvh] overflow-y-auto">
        {!submitted ?
        <>
            <DialogHeader className="text-center space-y-2">
              <DialogTitle className="text-2xl font-bold text-center leading-tight">
                🆓 Free Event Planning Kit
                <span className="block text-primary">💰 $50 OFF Your Booking</span>
              </DialogTitle>
              <DialogDescription className="text-center text-base">
                Get the complete checklist for planning your event in our space. We'll email and text it to you with your $50 OFF code.
              </DialogDescription>
            </DialogHeader>

            <form noValidate onSubmit={handleSubmit} className="space-y-4 mt-2">
              <CheckField check={check} name="firstName" className="space-y-2">
                <Label htmlFor="popup-first-name">First name</Label>
                <Input
                id="popup-first-name"
                placeholder="First name"
                value={firstName}
                onChange={(e) => {
                  setFirstName(e.target.value);
                }}
                disabled={submitting} />
              </CheckField>

              <CheckField check={check} name="email" className="space-y-2">
                <Label htmlFor="popup-email">Email address</Label>
                <Input
                id="popup-email"
                type="email"
                placeholder="Email address"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                }}
                disabled={submitting} />
              </CheckField>

              <CheckField check={check} name="phone" className="space-y-2">
                <Label htmlFor="popup-phone">Mobile phone</Label>
                <Input
                id="popup-phone"
                type="tel"
                placeholder="Mobile phone"
                value={phone}
                onChange={(e) => {
                  setPhone(formatPhoneNumber(e.target.value));
                }}
                maxLength={14}
                inputMode="numeric"
                disabled={submitting} />
              </CheckField>

              <CheckField check={check} name="eventDate" className="space-y-2">
                <Label htmlFor="popup-event-date">What date are you planning for?</Label>
                <Input
                id="popup-event-date"
                type="date"
                min={todayISO}
                value={eventDate}
                onChange={(e) => {
                  setEventDate(e.target.value);
                }}
                disabled={submitting} />
              </CheckField>

              <CheckField check={check} name="consent" className="space-y-2">
              <div className="flex items-start space-x-2">
                <Checkbox
                  id="popup-consent"
                  checked={consent}
                  onCheckedChange={(checked) => setConsent(checked as boolean)}
                  className="mt-0.5"
                />
                <Label htmlFor="popup-consent" className="text-[11px] font-normal cursor-pointer leading-snug text-muted-foreground">
                  {CONSENT_TEXT} <span className="text-destructive">*</span>
                </Label>
              </div>
              </CheckField>

              <CheckSummary check={check} />
              <Button type="submit" className="w-full" size="lg" disabled={submitting}>
                {submitting ?
              <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Sending...
                  </> :

              "Send My Kit + $50 OFF"
              }
              </Button>
            </form>
          </> :

        <div className="text-center py-6 space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-green-500/10">
              <CheckCircle2 className="h-7 w-7 text-green-500" />
            </div>
            <h3 className="text-xl font-bold">
              Your Event Planning Kit + $50 OFF Are on the Way
            </h3>
            <p className="text-muted-foreground">
              Check your email and text for your Event Planning Kit and your code for $50 OFF your venue rental.
            </p>
            <p className="text-sm text-foreground">
              <strong>Already know your date?</strong> Only 50% of total is needed to book.
            </p>
            <div className="flex flex-col gap-2 mt-4">
              <Button asChild size="lg">
                <a href="/book">Begin Your Booking</a>
              </Button>
              <Button asChild variant="outline">
                <a href="/schedule-tour">Book a Tour</a>
              </Button>
            </div>
            <p className="text-sm text-muted-foreground mt-4">
              Questions or did not receive the kit? Call or text 407 974 5979.
            </p>
          </div>
        }
      </DialogContent>
    </Dialog>);

}
