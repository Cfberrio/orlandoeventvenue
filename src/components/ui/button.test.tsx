import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Button } from "./button";

describe("Button ripple", () => {
  it("clears its ripple timer when unmounted mid-animation", () => {
    vi.useFakeTimers();
    const { unmount } = render(<Button>Go</Button>);
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});
