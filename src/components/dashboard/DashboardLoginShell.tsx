import type { ReactNode } from "react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import oevMark from "@/assets/oev-mark.svg";

/**
 * The one login layout for every OEV dashboard (Luis, 1dfqjx71353): OEV blue
 * background, white card, logo and "OEV <Role> Dashboard" centered, one line of
 * help, then the role's own sign-in as children. Only the look is shared; how
 * each role signs in does not change.
 */
export default function DashboardLoginShell({
  title,
  subtitle,
  corner,
  footer,
  children,
}: {
  title: string;
  subtitle: ReactNode;
  /** Top right of the card (the lessee's language switch). */
  corner?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-gradient-to-br from-primary via-primary to-primary/70 px-4 pb-[max(env(safe-area-inset-bottom),1rem)] pt-[max(env(safe-area-inset-top),1rem)]">
      <Card className="relative w-full max-w-md">
        {corner && <div className="absolute right-4 top-4">{corner}</div>}
        <CardHeader className="items-center text-center space-y-0 pt-8">
          <img src={oevMark} alt="Orlando Event Venue" width={99} height={56} className="h-14 w-auto mb-4" />
          <h1 className="text-2xl font-semibold leading-tight tracking-tight">{title}</h1>
          <p className="pt-2 text-sm text-muted-foreground text-balance">{subtitle}</p>
        </CardHeader>
        <CardContent>
          {children}
          {footer && <div className="mt-4 text-center text-xs text-muted-foreground">{footer}</div>}
        </CardContent>
      </Card>
    </div>
  );
}
