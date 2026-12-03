import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Download } from "lucide-react";
import { CANCELLATION_POLICY, CANCELLATION_POLICY_TITLE, NOT_CONFIRMED_REFUND } from "@/lib/cancellationPolicy";

const PDF_PATH = "/documents/terms-of-use.pdf";

const TermsOfUse = () => {
  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />

      <main className="flex-1 bg-muted/30">
        <div className="container mx-auto px-4 py-12">
          <div className="max-w-4xl mx-auto space-y-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <h1 className="text-3xl font-bold">Terms of Use</h1>
              <Button asChild variant="outline" size="sm">
                <a href={PDF_PATH} download="Orlando-Event-Venue-Terms-of-Use.pdf">
                  <Download className="h-4 w-4 mr-2" />
                  Download PDF
                </a>
              </Button>
            </div>

            <section id="cancellation-policy" className="rounded-lg border bg-background shadow-sm p-5 text-sm">
              <h2 className="text-lg font-semibold mb-2">{CANCELLATION_POLICY_TITLE}</h2>
              <p>{CANCELLATION_POLICY}</p>
              <p className="text-muted-foreground mt-1">{NOT_CONFIRMED_REFUND}</p>
            </section>

            <div className="rounded-lg border bg-background shadow-sm overflow-hidden">
              <iframe
                src={PDF_PATH}
                title="Terms of Use"
                className="w-full"
                style={{ height: "80vh" }}
              />
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default TermsOfUse;
