import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportClientError } from "@/lib/errorReporter";

// A render crash used to leave a blank white page and no trace. Now the
// visitor sees a way out and the error reaches the daily health check.

const CHUNK_RELOAD_KEY = "oev:chunk-reload";
/** One automatic reload per minute: a later publish reloads again, a broken one cannot loop. */
export const CHUNK_RELOAD_COOLDOWN_MS = 60_000;

/** After a publish, an open tab asks for old JS chunks that no longer exist. */
export function isStaleChunkError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return /dynamically imported module|Importing a module script failed|Loading chunk \d+ failed/i.test(msg);
}

interface State {
  error: Error | null;
}

export default class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (isStaleChunkError(error)) {
      try {
        const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY)) || 0;
        if (Date.now() - last > CHUNK_RELOAD_COOLDOWN_MS) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
          window.location.reload();
          return;
        }
      } catch {
        // sessionStorage blocked: fall through and show the fallback.
      }
    }
    const where = info.componentStack?.trim().split("\n")[0]?.trim();
    reportClientError("render", error, where);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="min-h-screen flex items-center justify-center p-6 bg-background">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-2xl font-bold text-foreground">Something went wrong on this page.</h1>
          <p className="text-muted-foreground">
            We have been notified. Reload the page to try again, or call us at (407) 974-5979.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            Reload page
          </button>
        </div>
      </div>
    );
  }
}
