import { useNavigate, useSearchParams } from "react-router-dom";
import Navigation from "@/components/Navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { CheckCircle2, Clock, XCircle } from "lucide-react";

interface InvoicePaymentProps {
  cancelled?: boolean;
}

// Landing pages for standalone invoice Stripe checkouts
// (create-invoice success_url -> /invoice-paid, cancel_url -> /invoice-cancelled).
// Standalone invoices aren't tied to a booking and the invoices table isn't
// publicly readable, so these pages are intentionally static.
const InvoicePayment = ({ cancelled = false }: InvoicePaymentProps) => {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Set on cancel_url by create-invoice / pay-invoice: lets the guest go
  // straight back to the permanent pay page (/pay/INV-xxxx).
  const invoiceNumber = params.get("invoice");
  const retryPath =
    cancelled && invoiceNumber && /^INV-[A-Z0-9-]{4,24}$/i.test(invoiceNumber)
      ? `/pay/${encodeURIComponent(invoiceNumber)}`
      : null;
  // Bank transfers (ACH) are not paid yet when Stripe sends the guest back:
  // the debit clears in up to 4 business days (ClickUp 1dfqjx6y59h).
  const ach = !cancelled && params.get("method") === "ach";

  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-accent/10">
      <Navigation />
      <div className="container mx-auto px-4 py-20">
        <div className="max-w-2xl mx-auto text-center space-y-6">
          <div className="flex justify-center">
            {cancelled ? (
              <XCircle className="h-20 w-20 text-destructive" />
            ) : ach ? (
              <Clock className="h-20 w-20 text-muted-foreground" />
            ) : (
              <CheckCircle2 className="h-20 w-20 text-green-500" />
            )}
          </div>

          <div>
            <h1 className="text-3xl font-bold mb-2">
              {cancelled ? "Payment Cancelled" : ach ? "Bank Transfer Submitted" : "Payment Received!"}
            </h1>
            <p className="text-lg text-muted-foreground">
              {cancelled
                ? "Your payment was cancelled. No charges were made."
                : ach
                ? "Thank you! Your bank transfer (ACH) is on its way. It usually takes about 4 business days to clear."
                : "Thank you! Your invoice has been paid."}
            </p>
          </div>

          <Card className="p-6 bg-accent/30">
            <p className="text-sm text-muted-foreground mb-4">
              {cancelled
                ? retryPath
                  ? "To try again, use the button below or the Pay Now button in your invoice email. The link doesn't expire."
                  : "To try again, reopen the payment link from your email. If the link has expired, contact us and we'll send you a fresh one."
                : ach
                ? "We'll email your receipt as soon as your bank confirms the payment. If anything looks off, just reply to the invoice email and we'll take care of it."
                : "A receipt will be emailed to you shortly. If anything looks off, just reply to the invoice email and we'll take care of it."}
            </p>
            <p className="text-sm text-muted-foreground mb-4">
              (407) 974-5979 &middot; Orlandoeventvenue@gmail.com
            </p>
            <div className="flex justify-center gap-3">
              {retryPath && <Button onClick={() => navigate(retryPath)}>Try again</Button>}
              <Button variant={cancelled ? "outline" : "default"} onClick={() => navigate("/")}>
                Return Home
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};

export default InvoicePayment;
