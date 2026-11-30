import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BellRing, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { isNativePlatform } from "@/lib/mobile/platform";
import { oevPush, setPushNavigator } from "@/lib/mobile/oevPush";

// OEV Ops app only. Attaches the push listeners at launch, re-registers a
// signed-in phone that already allowed notifications, and asks once, after
// sign-in, with its own card (the system prompt only appears after "Turn on").
// Renders nothing on the website.

const ASKED_KEY = "oev-push-asked";

export function NativePush() {
  const native = isNativePlatform();
  const navigate = useNavigate();
  const { user } = useAuth();
  // The id, not the object: useAuth hands out a new user object on every
  // token refresh, which would re-register hourly.
  const userId = user?.id ?? null;
  const [showCard, setShowCard] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!native) return;
    setPushNavigator((path) => navigate(path));
    void oevPush.attachPushListeners();
    return () => setPushNavigator(null);
  }, [native, navigate]);

  useEffect(() => {
    if (!native || !userId) {
      setShowCard(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const state = await oevPush.permission();
        if (cancelled) return;
        if (state === "granted") await oevPush.refreshPush();
        else setShowCard(state === "prompt" && localStorage.getItem(ASKED_KEY) !== "1");
      } catch (err) {
        console.warn("[push] permission check failed", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [native, userId]);

  if (!showCard) return null;

  const close = () => {
    localStorage.setItem(ASKED_KEY, "1");
    setShowCard(false);
  };

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-50 p-4"
      style={{ paddingBottom: "calc(var(--safe-area-inset-bottom, env(safe-area-inset-bottom)) + 1rem)" }}
    >
      <div className="mx-auto max-w-md rounded-2xl border bg-card p-4 shadow-xl">
        <div className="flex items-start gap-3">
          <BellRing className="h-5 w-5 shrink-0 text-primary mt-0.5" aria-hidden />
          <div className="space-y-1">
            <p className="font-semibold">Turn on notifications</p>
            <p className="text-sm text-muted-foreground">
              Get a heads-up the day before your events. The office also hears about new payments.
            </p>
          </div>
        </div>
        <div className="mt-4 flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={close} disabled={busy}>
            Not now
          </Button>
          <Button
            className="flex-1"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await oevPush.enablePush();
              } catch (err) {
                console.warn("[push] enable failed", err);
              } finally {
                setBusy(false);
                close();
              }
            }}
          >
            {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Turn on
          </Button>
        </div>
      </div>
    </div>
  );
}
