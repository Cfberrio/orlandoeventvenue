import { useState } from "react";
import { Loader2, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";

// Shown by /auth and /app when the sign-in worked but the role lookup failed
// (connection). The code is already spent, so the code screen would be a dead
// end; this retries the lookup or signs out to start over.
export default function RouteRetry({ onRetry, onSignOut }: { onRetry: () => void; onSignOut: () => Promise<void> }) {
  const [signingOut, setSigningOut] = useState(false);
  return (
    <div className="space-y-4 text-center">
      <WifiOff className="h-8 w-8 mx-auto text-muted-foreground" aria-hidden />
      <div className="space-y-1">
        <p className="font-medium">You're signed in</p>
        <p className="text-sm text-muted-foreground">We couldn't load your account. Check your connection.</p>
      </div>
      <Button className="w-full" onClick={onRetry} disabled={signingOut}>
        Try again
      </Button>
      <button
        type="button"
        className="text-sm text-muted-foreground underline-offset-4 hover:underline disabled:opacity-50"
        disabled={signingOut}
        onClick={async () => {
          setSigningOut(true);
          try {
            await onSignOut();
          } finally {
            setSigningOut(false);
          }
        }}
      >
        {signingOut && <Loader2 className="inline h-3 w-3 mr-1 animate-spin" />}
        Sign out
      </button>
    </div>
  );
}
