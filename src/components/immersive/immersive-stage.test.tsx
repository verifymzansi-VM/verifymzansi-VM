import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImmersiveStage } from "./immersive-stage";
import type { FeedSlide } from "@/lib/feed/types";

const slide = {
  key: "listings:one",
  id: "one",
  targetType: "listing",
  shareTitle: "An item",
  media: [
    { kind: "photo", url: "https://media.verifymzansi.com/a.jpg" },
    { kind: "photo", url: "https://media.verifymzansi.com/b.jpg" },
  ],
} as FeedSlide;

describe("ImmersiveStage arrows", () => {
  it("never shows a disabled arrow, even on hover or a touch screen", () => {
    render(
      <ImmersiveStage
        slide={slide}
        active
        mediaIndex={0}
        onMediaIndexChange={vi.fn()}
        onVideoViewRecorded={vi.fn()}
        autoplay={false}
      />
    );
    const previous = screen.getByRole("button", { name: "Previous photo or video" });
    const next = screen.getByRole("button", { name: "Next photo or video" });
    expect(previous).toBeDisabled();
    // `invisible` (visibility) wins over the hover and touch opacity classes.
    expect(previous.className).toContain("disabled:invisible");
    expect(previous.className).not.toContain("disabled:opacity-0");
    expect(next).toBeEnabled();
  });

  it("puts the arrows just outside the frame, always shown, and inside it in full screen", () => {
    render(
      <ImmersiveStage
        slide={slide}
        active
        mediaIndex={0}
        onMediaIndexChange={vi.fn()}
        onVideoViewRecorded={vi.fn()}
        autoplay={false}
      />
    );
    const previous = screen.getByRole("button", { name: "Previous photo or video" });
    const next = screen.getByRole("button", { name: "Next photo or video" });
    expect(previous.className).toContain("-left-14");
    expect(previous.className).toContain("[:fullscreen_&]:left-3");
    expect(next.className).toContain("-right-14");
    expect(next.className).toContain("[:fullscreen_&]:right-3");
    expect(next.className).not.toContain("opacity-0");
  });
});

describe("ImmersiveStage full screen", () => {
  const original = HTMLElement.prototype.requestFullscreen;
  afterEach(() => {
    HTMLElement.prototype.requestFullscreen = original;
  });

  it("a photo's full-screen button makes the frame full screen without opening the gallery", () => {
    const request = vi.fn().mockResolvedValue(undefined);
    HTMLElement.prototype.requestFullscreen = request;
    render(
      <ImmersiveStage
        slide={slide}
        active
        mediaIndex={0}
        onMediaIndexChange={vi.fn()}
        onVideoViewRecorded={vi.fn()}
        autoplay={false}
      />
    );
    const frame = screen.getByRole("button", { name: "Next photo or video" }).parentElement!;
    fireEvent.click(screen.getByRole("button", { name: "View full screen" }));
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.contexts[0]).toBe(frame);
    expect(screen.queryByRole("dialog")).toBeNull();
    // In full screen the same button says it leaves.
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: frame });
    act(() => {
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(screen.getByRole("button", { name: "Leave full screen" })).toBeInTheDocument();
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
  });

  it("a failure to leave full screen is ignored: the zoom gallery stays closed", async () => {
    const exit = vi.fn().mockRejectedValue(new Error("Not allowed"));
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit });
    render(
      <ImmersiveStage
        slide={slide}
        active
        mediaIndex={0}
        onMediaIndexChange={vi.fn()}
        onVideoViewRecorded={vi.fn()}
        autoplay={false}
      />
    );
    const frame = screen.getByRole("button", { name: "Next photo or video" }).parentElement!;
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: frame });
    try {
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "View full screen" }));
      });
      expect(exit).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
    }
  });

  it("a failure to enter full screen opens the zoom gallery instead", async () => {
    HTMLElement.prototype.requestFullscreen = vi.fn().mockRejectedValue(new Error("Denied"));
    render(
      <ImmersiveStage
        slide={slide}
        active
        mediaIndex={0}
        onMediaIndexChange={vi.fn()}
        onVideoViewRecorded={vi.fn()}
        autoplay={false}
      />
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "View full screen" }));
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("a click on the photo opens the zoom gallery", () => {
    HTMLElement.prototype.requestFullscreen = vi.fn().mockResolvedValue(undefined);
    render(
      <ImmersiveStage
        slide={slide}
        active
        mediaIndex={0}
        onMediaIndexChange={vi.fn()}
        onVideoViewRecorded={vi.fn()}
        autoplay={false}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Open photo 1 of 2 full screen" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(HTMLElement.prototype.requestFullscreen).not.toHaveBeenCalled();
  });
});

describe("ImmersiveStage photo step", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function renderAutoplaying(onMediaIndexChange = vi.fn()) {
    vi.useFakeTimers();
    render(
      <ImmersiveStage
        slide={slide}
        active
        mediaIndex={0}
        onMediaIndexChange={onMediaIndexChange}
        onVideoViewRecorded={vi.fn()}
        autoplay
      />
    );
    return onMediaIndexChange;
  }

  it("waits while the mouse is over the media, and moves on after it leaves", () => {
    const change = renderAutoplaying();
    const frame = screen.getByRole("button", { name: "Next photo or video" }).parentElement!;
    fireEvent.pointerEnter(frame, { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(7000));
    expect(change).not.toHaveBeenCalled();
    fireEvent.pointerLeave(frame, { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(6100));
    expect(change).toHaveBeenCalledWith(1, "auto");
  });

  it("waits while an arrow has keyboard focus", () => {
    const change = renderAutoplaying();
    act(() => screen.getByRole("button", { name: "Next photo or video" }).focus());
    act(() => vi.advanceTimersByTime(7000));
    expect(change).not.toHaveBeenCalled();
  });

  it("a video still moves on when it ends, even with the mouse over it", () => {
    const change = vi.fn();
    vi.useFakeTimers();
    const { container } = render(
      <ImmersiveStage
        slide={{
          ...slide,
          media: [{ kind: "video", url: "https://media.verifymzansi.com/v.mp4" }, slide.media[0]],
        }}
        active
        mediaIndex={0}
        onMediaIndexChange={change}
        onVideoViewRecorded={vi.fn()}
        autoplay
        analytics={false}
      />
    );
    const frame = screen.getByRole("button", { name: "Next photo or video" }).parentElement!;
    fireEvent.pointerEnter(frame, { pointerType: "mouse" });
    fireEvent.ended(container.querySelector("video")!);
    expect(change).toHaveBeenCalledWith(1, "auto");
  });

  it("moves on after six seconds when nothing holds it", () => {
    const change = renderAutoplaying();
    act(() => vi.advanceTimersByTime(6100));
    expect(change).toHaveBeenCalledWith(1, "auto");
  });
});
