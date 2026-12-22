/** @vitest-environment jsdom */
import { StrictMode } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FeedSlide } from "@/lib/feed/types";
import { VideoModeMedia } from "./video-mode-media";

const slide = {
  key: "listings:1",
  id: "00000000-0000-4000-8000-000000000123",
  targetType: "listing",
  vertical: "market",
  title: "Clip",
  media: [{ kind: "video", url: "https://example.com/clip.mp4", poster: null }],
} as unknown as FeedSlide;

const play = vi.fn();
let paused = true;

function emit(video: HTMLVideoElement, type: "play" | "pause") {
  paused = type === "pause";
  video.dispatchEvent(new Event(type));
}

beforeEach(() => {
  paused = true;
  play.mockReset();
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(() => paused);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement
  ) {
    play();
    emit(this as HTMLVideoElement, "play");
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
    this: HTMLMediaElement
  ) {
    if (!paused) emit(this as HTMLVideoElement, "pause");
  });
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

async function renderPlaying() {
  const onUserPause = vi.fn();
  await act(async () => {
    render(
      <VideoModeMedia
        slide={slide}
        active
        mediaIndex={0}
        muted
        held={false}
        constrained={false}
        analytics={false}
        ignoreTap={() => false}
        onPlayingChange={vi.fn()}
        onUserPause={onUserPause}
        onSoundBlocked={vi.fn()}
      />,
      { wrapper: StrictMode }
    );
  });
  expect(paused).toBe(false);
  // Strict mode runs every clean-up once, which takes the file away.
  expect(document.querySelector("video")).toHaveAttribute("src", "https://example.com/clip.mp4");
  play.mockClear();
  return { onUserPause, video: document.querySelector("video")! };
}

it("one tap plays a video again after the phone stopped it", async () => {
  const { onUserPause, video } = await renderPlaying();
  act(() => emit(video, "pause"));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^play/i }), { detail: 1 });
  });
  expect(play).toHaveBeenCalledTimes(1);
  expect(paused).toBe(false);
  expect(onUserPause).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: /^pause/i })).toBeInTheDocument();
});

it("a tap pauses, and the next tap plays", async () => {
  const { onUserPause } = await renderPlaying();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^pause/i }), { detail: 1 });
  });
  expect(paused).toBe(true);
  expect(onUserPause).toHaveBeenCalledTimes(1);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^play/i }), { detail: 1 });
  });
  expect(paused).toBe(false);
});
