import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { deleteCookie, HONOR_AD_OPT_OUT, onConsentChange } from "@/lib/tracking/consent";
import { clearIdentity } from "@/lib/tracking/identity";
import { initPixelIfAllowed, pixelPageView } from "@/lib/tracking/pixel";
import { captureTestEventCode } from "@/lib/tracking/testMode";
import { track } from "@/lib/tracking/track";
import { ConsentBanner } from "./ConsentBanner";
import { isNativePlatform } from "@/lib/mobile/platform";

/**
 * Back-office prefixes that are never measured. The team's own navigation
 * would pollute the funnel and, worse, feed Meta an audience built out of
 * staff devices — a retargeting list of your own employees.
 */
// /app = OEV Ops entry (iOS shell): no pixel, no banner, no App Tracking Transparency prompt.
// /lessee = private dashboard like the others; the cookie banner also covered its login on phones.
const EXCLUDED_PREFIXES = ["/admin", "/staff", "/lessee", "/auth", "/app", "/stripe/"];

function isExcluded(pathname: string): boolean {
  return EXCLUDED_PREFIXES.some((p) => pathname === p || pathname.startsWith(p));
}

/**
 * Mounted once inside the router: SPA page views (internal ledger + Pixel),
 * consent side effects, and the cookie banner itself.
 */
export function TrackingRoot() {
  const { pathname } = useLocation();
  // The iOS app (OEV Ops) is never measured: no pixel, banner or ATT prompt.
  const excluded = isNativePlatform() || isExcluded(pathname);

  useEffect(
    () =>
      onConsentChange(({ prefs }) => {
        // With enforcement on, an explicit advertising opt-out stops Pixel
        // events and removes its browser identifiers.
        if (HONOR_AD_OPT_OUT) {
          if (prefs.advertising) {
            if (initPixelIfAllowed()) pixelPageView();
          } else {
            // Technical revoke: Meta's identifiers leave with the consent.
            deleteCookie("_fbp");
            deleteCookie("_fbc");
          }
          if (!prefs.analytics) {
            clearIdentity();
            return;
          }
        }
        track("consent_updated");
      }),
    [],
  );

  useEffect(() => {
    if (excluded) return;
    // Before the first track(): a QA session's code must ride on it.
    captureTestEventCode();
    initPixelIfAllowed();
    pixelPageView();
    track("page_viewed");
  }, [pathname, excluded]);

  if (excluded) return null;
  return <ConsentBanner />;
}
