import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDwellView } from "./use-dwell-view";
import { VideoViewTracker } from "@/components/ui/video-view-tracker";
import type { FeedSlide } from "@/lib/feed/types";
import { resetContentViewQueueForTests } from "@/lib/views/content-views";

const SLIDE_A = {
  key: "listings:a",
  id: "00000000-0000-4000-8000-0000000000a1",
  targetType: "listing",
  vertical: "market",
} as FeedSlide;

const SLIDE_B = {
  key: "listings:b",
  id: "00000000-0000-4000-8000-0000000000b2",
  targetType: "business",
  vertical: "business",
} as FeedSlide;

function ViewerHarness({
  slide,
  surface = "video:market",
  onCounted,
  withVideo = false,
}: {
  slide: FeedSlide | undefined;
  surface?: string | null;
  onCounted: (slide: FeedSlide) => void;
  withVideo?: boolean;
}) {
  useDwellView(slide, surface, onCounted);
  if (!withVideo || !slide) return null;
  return (
    <VideoViewTracker
      targetId={slide.id}
      targetType={slide.targetType}
      surface={surface ?? undefined}
    >
      <video src="/clip.mp4" />
    </VideoViewTracker>
  );
}

describe("useDwellView", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    localStorage.clear();
    resetContentViewQueueForTests();
    fetchMock.mockReset().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, counted: [SLIDE_A.id] }),
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("counts a slide view when a regular video plays alongside it in Video mode", async () => {
    const onCounted = vi.fn();
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const { container } = render(
      <ViewerHarness slide={SLIDE_A} surface="video:market" onCounted={onCounted} withVideo />
    );
    const video = container.querySelector("video")!;
    Object.defineProperty(video, "paused", { configurable: true, value: false });
    Object.defineProperty(video, "duration", { configurable: true, value: 30 });
    fireEvent.playing(video);
    for (let i = 0; i < 4; i++) {
      now += 500;
      video.currentTime += 0.5;
      fireEvent.timeUpdate(video);
    }

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });

    expect(onCounted).toHaveBeenCalledTimes(1);
    expect(onCounted).toHaveBeenCalledWith(SLIDE_A);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).events).toEqual([
      {
        type: "listing",
        id: SLIDE_A.id,
        source: "page",
        surface: "video:market",
      },
    ]);
  });

  it("counts a slide view even if a very short video hits engaged before the 2s dwell", async () => {
    const onCounted = vi.fn();
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, counted: [] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, counted: [SLIDE_A.id] }) });
    const { container } = render(
      <ViewerHarness slide={SLIDE_A} surface="video:market" onCounted={onCounted} withVideo />
    );
    const video = container.querySelector("video")!;
    Object.defineProperty(video, "paused", { configurable: true, value: false });
    Object.defineProperty(video, "duration", { configurable: true, value: 1.5 });
    fireEvent.playing(video);
    now += 1500;
    video.currentTime = 1.5;
    fireEvent.timeUpdate(video);
    fireEvent.ended(video);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });

    expect(onCounted).toHaveBeenCalledTimes(1);
    expect(onCounted).toHaveBeenCalledWith(SLIDE_A);
    const allEvents = fetchMock.mock.calls.flatMap((call) => JSON.parse(call[1].body).events);
    expect(allEvents).toContainEqual({
      type: "listing",
      id: SLIDE_A.id,
      source: "page",
      surface: "video:market",
    });
  });

  it("cancels if swiped away before 2s, but still credits onCounted if swiped away after 2s", async () => {
    const onCounted = vi.fn();
    const { rerender } = render(
      <ViewerHarness slide={SLIDE_A} surface="video:market" onCounted={onCounted} />
    );

    // Swipe away before 2s -> cancelled, no request for SLIDE_A.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    rerender(<ViewerHarness slide={SLIDE_B} surface="video:business" onCounted={onCounted} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(fetchMock).not.toHaveBeenCalled();

    // Dwell 2.05s on SLIDE_B, then swipe back to SLIDE_A before the batch flushes.
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ok: true, counted: [SLIDE_B.id] }),
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    rerender(<ViewerHarness slide={SLIDE_A} surface="video:market" onCounted={onCounted} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(onCounted).toHaveBeenCalledWith(SLIDE_B);
  });

  it("does not invoke onCounted after the viewer unmounts", async () => {
    const onCounted = vi.fn();
    const { unmount } = render(
      <ViewerHarness slide={SLIDE_A} surface="video:market" onCounted={onCounted} />
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2050);
    });
    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(onCounted).not.toHaveBeenCalled();
  });
});
