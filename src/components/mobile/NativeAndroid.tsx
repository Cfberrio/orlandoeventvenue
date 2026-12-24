import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { isAndroid } from "@/lib/mobile/platform";
import { barChromeFor, postBarChrome } from "@/lib/mobile/native-shell";
import { closeTopDialog, decideBack, findPageBack, hasOpenDialog, mayLeave, pageBackState } from "@/lib/mobile/back-button";
import { APP_HOMES } from "@/lib/appEntry";

// OEV Ops on Android only: the system Back button, and the color of the bands
// behind the status and navigation bars (WKWebView does that by itself on
// iOS). Renders nothing, and does nothing on iOS or the website.

const ROOTS = ["/app", APP_HOMES.admin, APP_HOMES.staff];

export function NativeAndroid() {
  const android = isAndroid();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  useEffect(() => {
    if (!android) return;
    let remove: (() => void) | null = null;
    let gone = false;
    void import("@capacitor/app").then(async ({ App }) => {
      const handle = await App.addListener("backButton", ({ canGoBack }) => {
        const pageBack = findPageBack();
        const next = decideBack(
          { pathname: pathRef.current, canGoBack, dialogOpen: hasOpenDialog(), pageBack: pageBackState(pageBack) },
          ROOTS,
        );
        if (next.action === "close-dialog") closeTopDialog();
        else if (next.action === "page-back") pageBack?.click();
        else if (next.action === "minimize") void App.minimizeApp();
        else if (next.action === "ignore" || !mayLeave()) return;
        else if (next.action === "history-back") navigate(-1);
        else navigate(next.to, { replace: true });
      });
      if (gone) void handle.remove();
      else remove = () => void handle.remove();
    });
    return () => {
      gone = true;
      remove?.();
    };
  }, [android, navigate]);

  useEffect(() => {
    if (!android) return;
    let last = "";
    const report = () => {
      const chrome = barChromeFor(
        [document.body, document.documentElement].map((el) => getComputedStyle(el).backgroundColor),
      );
      const key = `${chrome.color}:${chrome.darkIcons}`;
      if (key === last) return;
      last = key;
      postBarChrome(chrome);
    };
    // After the boot canvas is gone and the route has painted; again when the
    // theme class changes.
    const timer = setTimeout(report, 50);
    const observer = new MutationObserver(report);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    observer.observe(document.body, { attributes: true, attributeFilter: ["class", "style"] });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [android, pathname]);

  return null;
}
