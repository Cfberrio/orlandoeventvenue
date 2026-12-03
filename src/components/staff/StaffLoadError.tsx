import { AlertTriangle, RefreshCw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { errorText } from "@/lib/staffPortal";

// ClickUp 1dfqjx6wzvp: for three days a failed load looked like "No bookings
// assigned to you", so staff thought they had no work. A failed load is never
// an empty list: say it failed, offer a retry and the office number.
export default function StaffLoadError({
  what,
  error,
  onRetry,
}: {
  what: string;
  error?: unknown;
  onRetry?: () => void;
}) {
  return (
    <Card role="alert" className="border-destructive/40 bg-destructive/5">
      <CardContent className="py-8 text-center space-y-3">
        <AlertTriangle className="h-8 w-8 text-destructive mx-auto" />
        <p className="font-semibold text-foreground">We couldn't load {what}.</p>
        <p className="text-sm text-muted-foreground">
          This is a problem on our side, not your schedule. Try again; if it keeps failing call the office at (407) 974-5979.
        </p>
        {error ? <p className="text-xs text-muted-foreground font-mono break-words">{errorText(error, "")}</p> : null}
        {onRetry && (
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw className="h-4 w-4 mr-2" />
            Try again
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
