import { useEffect } from "react";
import { Navigate, useLocation, useNavigationType } from "react-router-dom";
import { isNativePlatform } from "@/lib/mobile/platform";
import { notifyNativeReady, scrollNativeToTop } from "@/lib/mobile/native-shell";
import { isAllowedNativePath } from "@/lib/mobile/nativeRoutes";

// Inside the iOS app (OEV Ops), only the team side exists: /app (sign-in),
// /admin/* and /staff/*. Anything else (the public site, booking, /auth,
// /staff/login) goes to /app, so nobody lands on the marketing home or the
// booking popup. On the website this renders nothing.

export function NativeRouteGuard() {
  const native = isNativePlatform();
  const { pathname, search } = useLocation();
  const navigationType = useNavigationType();

  const allowed = isAllowedNativePath(pathname);

  useEffect(() => {
    // Not while "/" is being redirected: the public home would show for a moment.
    if (!native || !allowed) return;
    // The shell paints html blue at document start (no white flash). Drop it
    // on every load, including full reloads after the launch cover is gone.
    document.getElementById("oev-boot-canvas")?.remove();
    // First app route rendered: lift the shell's launch cover.
    requestAnimationFrame(() => notifyNativeReady());
  }, [native, allowed]);

  // A new screen starts at its top. The page scroll carries over between routes:
  // after sign-in (iOS scrolls to the focused code field) the first screen
  // opened with its menu out of sight. Going back keeps the browser's position.
  useEffect(() => {
    if (native && navigationType !== "POP") scrollNativeToTop();
  }, [native, pathname, navigationType]);

  if (!native || allowed) return null;
  // Keep ?token_hash= if an email link was ever opened in the app.
  const params = new URLSearchParams(search);
  const keep = params.get("token_hash") ? `?token_hash=${encodeURIComponent(params.get("token_hash")!)}` : "";
  return <Navigate to={`/app${keep}`} replace />;
}
