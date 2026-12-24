import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Download } from "lucide-react";

const PDF_PATH = "/documents/privacy-policy.pdf";

const PrivacyPolicy = () => {
  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />

      <main className="flex-1 bg-muted/30">
        <div className="container mx-auto px-4 py-12">
          <div className="max-w-4xl mx-auto space-y-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <h1 className="text-3xl font-bold">Privacy Policy</h1>
              <Button asChild variant="outline" size="sm">
                <a href={PDF_PATH} download="Orlando-Event-Venue-Privacy-Policy.pdf">
                  <Download className="h-4 w-4 mr-2" />
                  Download PDF
                </a>
              </Button>
            </div>

            <div className="rounded-lg border bg-background shadow-sm overflow-hidden">
              <iframe
                src={PDF_PATH}
                title="Privacy Policy"
                className="w-full"
                style={{ height: "80vh" }}
              />
            </div>

            {/* App Store and Google Play privacy URL of OEV Ops points to this page. */}
            <section className="rounded-lg border bg-background shadow-sm p-6 space-y-3 text-sm leading-relaxed">
              <h2 className="text-xl font-semibold">OEV Ops (iPhone and Android app for our team)</h2>
              <p>
                OEV Ops is used only by Orlando Event Venue staff and office accounts. Guests do not need it, and nobody
                can sign up in the app.
              </p>
              <p>
                It uses the team member's name, work email and account ID to sign them in, and a notification token from
                their phone to send booking alerts if they turn notifications on. Photos a team member adds to a report
                are saved with that report. The camera and photo library are used only when they choose to add a photo.
              </p>
              <p>
                The app has no advertising, no analytics and no tracking across other apps or websites. Signing out
                removes the notification token. If something fails, the app sends us an error report without names or emails. To correct or delete a team account, write to{" "}
                <a className="underline" href="mailto:orlandoglobalministries@gmail.com">orlandoglobalministries@gmail.com</a>.
              </p>
            </section>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default PrivacyPolicy;
