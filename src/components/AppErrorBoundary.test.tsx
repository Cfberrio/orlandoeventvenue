import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";

const report = vi.hoisted(() => vi.fn());
vi.mock("@/lib/errorReporter", () => ({ reportClientError: report }));

import AppErrorBoundary, { CHUNK_RELOAD_COOLDOWN_MS, isStaleChunkError } from "./AppErrorBoundary";

const realLocation = window.location;

function Boom({ message }: { message: string }): JSX.Element {
  throw new Error(message);
}

describe("AppErrorBoundary", () => {
  beforeEach(() => {
    report.mockClear();
    sessionStorage.clear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    Object.defineProperty(window, "location", { value: realLocation, configurable: true });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("renders children when nothing breaks", () => {
    render(<AppErrorBoundary><p>fine</p></AppErrorBoundary>);
    expect(screen.getByText("fine")).toBeInTheDocument();
  });

  it("shows a way out instead of a white page, and reports the crash", () => {
    render(<AppErrorBoundary><Boom message="render exploded" /></AppErrorBoundary>);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong on this page.");
    expect(screen.getByRole("button", { name: "Reload page" })).toBeInTheDocument();
    expect(report).toHaveBeenCalledWith("render", expect.objectContaining({ message: "render exploded" }), expect.any(String));
  });

  it("recognizes stale chunks after a publish", () => {
    expect(isStaleChunkError(new Error("Failed to fetch dynamically imported module: https://x/assets/a.js"))).toBe(true);
    expect(isStaleChunkError(new Error("Importing a module script failed."))).toBe(true);
    expect(isStaleChunkError(new Error("render exploded"))).toBe(false);
  });

  it("a stale chunk reloads once per minute, then shows the fallback", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T15:00:00Z"));
    const reload = vi.fn();
    Object.defineProperty(window, "location", { value: { ...window.location, reload }, configurable: true });
    const stale = "Failed to fetch dynamically imported module: /assets/x.js";
    const first = render(<AppErrorBoundary><Boom message={stale} /></AppErrorBoundary>);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
    first.unmount();
    render(<AppErrorBoundary><Boom message={stale} /></AppErrorBoundary>);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("a publish later in the same tab reloads again", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T15:00:00Z"));
    const reload = vi.fn();
    Object.defineProperty(window, "location", { value: { ...realLocation, reload }, configurable: true });
    const stale = "Failed to fetch dynamically imported module: /assets/x.js";
    render(<AppErrorBoundary><Boom message={stale} /></AppErrorBoundary>).unmount();
    vi.setSystemTime(new Date(Date.now() + CHUNK_RELOAD_COOLDOWN_MS + 1));
    render(<AppErrorBoundary><Boom message={stale} /></AppErrorBoundary>);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
