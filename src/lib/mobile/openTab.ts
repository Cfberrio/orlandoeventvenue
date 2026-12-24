import { isNativePlatform } from "./platform";

/**
 * A blank tab opened inside the tap, so the browser does not block it while the
 * link is fetched. Null in the app: there are no tabs, and Android's web view
 * would load the blank page over the app itself. Callers then navigate the
 * window, and the shell hands any outside link to the browser.
 */
export function openBlankTab(): Window | null {
  return isNativePlatform() ? null : window.open("about:blank", "_blank");
}
