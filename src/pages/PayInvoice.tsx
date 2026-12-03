import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import Navigation from "@/components/Navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

// Permanent invoice link: orlandoeventvenue.org/pay/INV-xxxx (ClickUp 1dfqjx6wgtn).
// The emailed "Pay Now" button points here and never expires. The pay-invoice
// edge function answers with a Stripe URL (reused or freshly opened) or a state.

type PayState = "loading" | "redirect" | "paid" | "void" | "not_found" | "processing" | "busy" | "error";

interface PayResponse {
  state?: Exclude<PayState, "loading">;
  url?: string;
}

// Only Stripe-hosted pages are followed.
const STRIPE_URL = /^https:\/\/(checkout|buy)\.stripe\.com\//;

const COPY: Record<Exclude<PayState, "loading" | "redirect">, { title: string; body: string }> = {
  paid: {
    title: "This invoice is already paid",
    body: "Thank you! Your receipt was sent by email. If you need another copy, just reply to your invoice email.",
  },
  void: {
    title: "This invoice is no longer active",
    body: "It was cancelled or replaced. Please contact us and we'll send you the right one.",
  },
  not_found: {
    title: "We couldn't find this invoice",
    body: "Please check the link in your invoice email, or contact us and we'll help you.",
  },
  processing: {
    title: "Your payment is being processed",
    body: "It can take a minute to show up. You'll receive a receipt by email as soon as it's confirmed.",
  },
  busy: {
    title: "We're updating this invoice",
    body: "Please try again in a minute.",
  },
  error: {
    title: "We couldn't open the payment page",
    body: "Please try again. If it keeps happening, call us and we'll help you pay.",
  },
};

const PayInvoice = () => {
  const { invoiceNumber = "" } = useParams<{ invoiceNumber: string }>();
  const navigate = useNavigate();
  const [state, setState] = useState<PayState>("loading");
  const autoRetried = useRef(false);

  const open = useCallback(async () => {
    setState("loading");
    try {
      const { data, error } = await supabase.functions.invoke<PayResponse>("pay-invoice", {
        body: { invoice_number: invoiceNumber },
      });
      if (error || !data?.state) throw error ?? new Error("empty response");
      if (data.state === "redirect" && data.url && STRIPE_URL.test(data.url)) {
        setState("redirect");
        window.location.replace(data.url);
        return;
      }
      if (data.state === "busy" && !autoRetried.current) {
        autoRetried.current = true;
        setTimeout(() => void open(), 2500);
        return;
      }
      setState(data.state === "redirect" ? "error" : data.state);
    } catch (e) {
      console.error("[pay-invoice]", e);
      setState("error");
    }
  }, [invoiceNumber]);

  useEffect(() => {
    void open();
  }, [open]);

  const waiting = state === "loading" || state === "redirect";
  const copy = waiting ? null : COPY[state];
  const canRetry = state === "busy" || state === "error";

  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-accent/10">
      <Navigation />
      <div className="container mx-auto px-4 py-20">
        <div className="max-w-2xl mx-auto text-center space-y-6">
          <div className="flex justify-center">
            {waiting ? (
              <Loader2 className="h-16 w-16 animate-spin text-muted-foreground" aria-hidden />
            ) : state === "paid" ? (
              <CheckCircle2 className="h-20 w-20 text-green-500" aria-hidden />
            ) : state === "processing" || state === "busy" ? (
              <Clock className="h-20 w-20 text-muted-foreground" aria-hidden />
            ) : (
              <XCircle className="h-20 w-20 text-destructive" aria-hidden />
            )}
          </div>

          <div>
            <h1 className="text-3xl font-bold mb-2">
              {waiting ? "Opening your secure payment page…" : copy!.title}
            </h1>
            <p className="text-lg text-muted-foreground">
              {waiting ? `Invoice ${invoiceNumber.toUpperCase()}` : copy!.body}
            </p>
          </div>

          {!waiting && (
            <Card className="p-6 bg-accent/30">
              <p className="text-sm text-muted-foreground mb-1">Invoice {invoiceNumber.toUpperCase()}</p>
              <p className="text-sm text-muted-foreground mb-4">
                (407) 974-5979 &middot; Orlandoeventvenue@gmail.com
              </p>
              <div className="flex justify-center gap-3">
                {canRetry && (
                  <Button onClick={() => void open()}>Try again</Button>
                )}
                <Button variant="outline" onClick={() => navigate("/")}>
                  Return Home
                </Button>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
};

export default PayInvoice;
