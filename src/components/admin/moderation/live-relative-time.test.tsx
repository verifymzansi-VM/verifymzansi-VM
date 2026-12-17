import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveRelativeTime } from "./live-relative-time";

afterEach(() => vi.useRealTimers());

describe("LiveRelativeTime", () => {
  it("updates the shown time as the minutes pass", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T10:13:00Z"));
    render(<LiveRelativeTime date="2026-12-16T10:00:00Z" />);
    const first = document.querySelector("time")!.textContent;
    act(() => {
      vi.setSystemTime(new Date("2026-12-16T10:20:00Z"));
      vi.advanceTimersByTime(30_000);
    });
    expect(document.querySelector("time")!.textContent).not.toBe(first);
  });
});
