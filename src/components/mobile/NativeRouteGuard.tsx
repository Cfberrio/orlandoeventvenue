import { useEffect } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { isNativePlatform } from "@/lib/mobile/platform";
import { notifyNativeReady } from "@/lib/mobile/native-shell";
import { isAllowedNativePath } from "@/lib/mobile/nativeRoutes";

// Inside the iOS app (OEV Ops), only the team side exists: /app (sign-in),
// /admin/* and /staff/*. Anything else (the public site, booking, /auth,
// /staff/login) goes to /app, so nobody lands on the marketing home or the
// booking popup. On the website this renders nothing.

export function NativeRouteGuard() {
  const native = isNativePlatform();
  const { pathname, search } = useLocation();

  useEffect(() => {
    if (!native) return;
    // The shell paints html blue at document start (no white flash). Drop it
    // on every load, including full reloads after the launch cover is gone.
    document.getElementById("oev-boot-canvas")?.remove();
    // First route rendered: lift the shell's launch cover.
    requestAnimationFrame(() => notifyNativeReady());
  }, [native]);

  if (!native || isAllowedNativePath(pathname)) return null;
  // Keep ?token_hash= if an email link was ever opened in the app.
  const params = new URLSearchParams(search);
  const keep = params.get("token_hash") ? `?token_hash=${encodeURIComponent(params.get("token_hash")!)}` : "";
  return <Navigate to={`/app${keep}`} replace />;
}
