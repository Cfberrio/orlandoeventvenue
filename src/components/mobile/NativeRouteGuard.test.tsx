import { act, render } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ native: true }));
vi.mock("@/lib/mobile/platform", () => ({ isNativePlatform: () => platform.native }));

import { NativeRouteGuard } from "./NativeRouteGuard";

let go: ReturnType<typeof useNavigate>;
let path = "";
function Nav() {
  path = useLocation().pathname;
  go = useNavigate();
  return null;
}
const mount = (at = "/staff") =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <NativeRouteGuard />
      <Nav />
    </MemoryRouter>,
  );

describe("NativeRouteGuard scroll", () => {
  const scrollTo = vi.fn();
  beforeEach(() => {
    scrollTo.mockReset();
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
  });
  afterEach(() => {
    platform.native = true;
  });

  it("starts a new screen at the top, and leaves Back alone", () => {
    mount();
    act(() => go("/staff/schedule"));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    act(() => go(-1));
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it("asks the iOS shell, which can scroll clear of the status bar", () => {
    const postMessage = vi.fn();
    vi.stubGlobal("webkit", { messageHandlers: { oevScrollTop: { postMessage } } });
    mount();
    act(() => go("/staff/schedule"));
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(scrollTo).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("does nothing on the website", () => {
    platform.native = false;
    mount();
    act(() => go("/staff/schedule"));
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe("NativeRouteGuard launch cover", () => {
  it("stays until the redirect away from the public home is done", () => {
    const seen: string[] = [];
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => (run(), 0));
    const oevReady = { postMessage: () => void seen.push(path) };
    vi.stubGlobal("webkit", { messageHandlers: { oevReady, oevScrollTop: { postMessage: () => {} } } });
    mount("/");
    expect(seen).toEqual(["/app"]);
    vi.unstubAllGlobals();
  });
});
