// Inside the iOS app (OEV Ops), only the team side exists: /app (sign-in),
// /admin/* and /staff/*. Used by NativeRouteGuard and by push taps.

export function isAllowedNativePath(pathname: string): boolean {
  const p = pathname.toLowerCase();
  if (p === "/app" || p.startsWith("/app/")) return true;
  if (p === "/admin" || p.startsWith("/admin/")) return true;
  if (p === "/staff/login") return false;
  return p === "/staff" || p.startsWith("/staff/");
}
