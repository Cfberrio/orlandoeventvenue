import { useState, type ReactNode } from "react";
import { Loader2, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import oevMarkWhite from "@/assets/oev-mark-white.svg";
import { cn } from "@/lib/utils";

/** Buttons and links that sit on the blue bar. */
export const ON_BAR = "text-primary-foreground hover:bg-white/10 hover:text-primary-foreground";

/**
 * Logo + "<Role> Dashboard". The logo already says "OEV", so the text does not
 * repeat it (same as DR); screen readers get the full name.
 */
export function DashboardBrand({
  name,
  detail,
  as: Tag = "h1",
}: {
  /** Full name, "OEV Staff Dashboard". */
  name: string;
  /** Who is signed in: the admin's email, the staff member, the lessee. */
  detail?: ReactNode;
  as?: "h1" | "div";
}) {
  return (
    <div className="flex items-center gap-2 sm:gap-3 min-w-0 text-primary-foreground">
      <img src={oevMarkWhite} alt="" width={49} height={28} className="h-6 sm:h-7 w-auto shrink-0" />
      <div className="min-w-0">
        <Tag className="text-sm min-[390px]:text-base sm:text-lg font-semibold leading-tight truncate" aria-label={name}>
          {name.replace(/^OEV | OEV$/, "")}
        </Tag>
        {detail && <p className="text-xs leading-tight truncate">{detail}</p>}
      </div>
    </div>
  );
}

/**
 * The one header bar for every OEV dashboard (Luis, 1dfqjx71353): full-width
 * OEV blue, logo and name on the left, Sign Out on the right. `menu` is the
 * phone menu button (Admin and Staff); `actions` go before Sign Out.
 */
export default function DashboardHeader({
  name,
  detail,
  menu,
  actions,
  signOutLabel = "Sign Out",
  onSignOut,
}: {
  name: string;
  detail?: ReactNode;
  menu?: ReactNode;
  actions?: ReactNode;
  signOutLabel?: string;
  onSignOut: () => void | Promise<void>;
}) {
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <header className="h-16 shrink-0 bg-primary flex items-center justify-between gap-2 sm:gap-4 px-4 lg:px-6">
      <div className="flex items-center gap-1 min-w-0">
        {menu}
        <DashboardBrand name={name} detail={detail} />
      </div>
      <div className="flex items-center gap-1 sm:gap-3 shrink-0">
        {actions}
        <Button
          variant="ghost"
          size="sm"
          className={cn(ON_BAR, "px-2 sm:px-3")}
          aria-label={signOutLabel}
          disabled={signingOut}
          onClick={() => void handleSignOut()}
        >
          {signingOut ? <Loader2 className="h-4 w-4 sm:mr-2 animate-spin" /> : <LogOut className="h-4 w-4 sm:mr-2" />}
          <span className="hidden sm:inline">{signOutLabel}</span>
        </Button>
      </div>
    </header>
  );
}
