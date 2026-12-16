import "@/oev-marketing.css";
import "@/components/PhotoBand.css";
import OevNav from "@/components/home/OevNav";
import OevFooter from "@/components/home/OevFooter";
import MobileBar from "@/components/home/MobileBar";
import { EventPageView } from "@/components/events/EventPageView";
import { usePricing } from "@/hooks/usePricing";
import type { EventPage } from "@/lib/eventPages";

/** Live version of an event page: same body as the build-time HTML, plus nav and live prices. */
const EventLanding = ({ page }: { page: EventPage }) => {
  const { pricing, isLoading, isError } = usePricing();
  return (
    <div className="oev">
      <OevNav home="/" />
      <main>
        <EventPageView page={page} rates={isLoading || isError ? null : pricing} />
      </main>
      <OevFooter />
      <MobileBar />
    </div>
  );
};

export default EventLanding;
