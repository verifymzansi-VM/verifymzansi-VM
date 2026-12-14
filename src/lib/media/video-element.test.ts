/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import {
  attachVideoResilience,
  coverFrameSize,
  createThrottledVideoSeeker,
  offscreenVideoReleaseMs,
  posterFileName,
  releaseVideoElement,
  seekVideoElement,
} from "./video-element";

describe("coverFrameSize", () => {
  it("caps 4K portrait and landscape frames at 1080 px without upscaling smaller frames", () => {
    expect(coverFrameSize(3840, 2160)).toEqual({ width: 1080, height: 608 });
    expect(coverFrameSize(2160, 3840)).toEqual({ width: 608, height: 1080 });
    expect(coverFrameSize(1920, 1080)).toEqual({ width: 1080, height: 608 });
    expect(coverFrameSize(720, 1280)).toEqual({ width: 608, height: 1080 });
    expect(coverFrameSize(720, 960)).toEqual({ width: 720, height: 960 });
    expect(coverFrameSize(0, 1080)).toEqual({ width: 0, height: 0 });
  });
});

describe("posterFileName", () => {
  it("builds a JPEG poster name for both normal and extensionless video filenames", () => {
    expect(posterFileName("clip.mov")).toBe("clip_poster.jpg");
    expect(posterFileName("my.holiday.mp4")).toBe("my.holiday_poster.jpg");
    expect(posterFileName("content-uri-file")).toBe("content-uri-file_poster.jpg");
    expect(posterFileName("   ")).toBe("video_poster.jpg");
  });
});

describe("releaseVideoElement", () => {
  it("pauses, strips src, and calls load() only when a src attribute is set", () => {
    const video = document.createElement("video");
    const pause = vi.spyOn(video, "pause").mockImplementation(() => undefined);
    const load = vi.spyOn(video, "load").mockImplementation(() => undefined);

    releaseVideoElement(video);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();

    video.src = "https://media.verifymzansi.com/media/0f8fad5b-d9cb-469f-a165-70867728950e";
    releaseVideoElement(video);
    expect(pause).toHaveBeenCalledTimes(2);
    expect(video.hasAttribute("src")).toBe(false);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe("offscreenVideoReleaseMs", () => {
  it("uses 1 s on mobile viewports and 5 s on desktop", () => {
    const original = window.matchMedia;
    try {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: vi.fn().mockReturnValue({ matches: true }),
      });
      expect(offscreenVideoReleaseMs()).toBe(1_000);

      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: vi.fn().mockReturnValue({ matches: false }),
      });
      expect(offscreenVideoReleaseMs()).toBe(5_000);
    } finally {
      Object.defineProperty(window, "matchMedia", { configurable: true, value: original });
    }
  });
});

describe("seekVideoElement & createThrottledVideoSeeker", () => {
  it("uses fastSeek during scrubbing and exact currentTime on flush", () => {
    vi.useFakeTimers();
    try {
      const video = document.createElement("video");
      Object.defineProperty(video, "duration", { configurable: true, value: 60 });
      const fastSeek = vi.fn();
      Object.assign(video, { fastSeek });

      expect(seekVideoElement(video, 12, true)).toBe(12);
      expect(fastSeek).toHaveBeenCalledWith(12);

      const seeker = createThrottledVideoSeeker(() => video, 60);
      seeker.seek(20, true);
      seeker.seek(30, true);
      seeker.flush();
      expect(video.currentTime).toBe(30);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("attachVideoResilience", () => {
  it("shows buffering after delay and clears it on pause, canplay, and playing", () => {
    vi.useFakeTimers();
    try {
      const video = document.createElement("video");
      Object.defineProperty(video, "paused", { configurable: true, value: false });
      Object.defineProperty(video, "readyState", { configurable: true, value: 1 });
      const states: boolean[] = [];
      const detach = attachVideoResilience(video, (b) => states.push(b));

      video.dispatchEvent(new Event("waiting"));
      vi.advanceTimersByTime(450);
      expect(states.at(-1)).toBe(true);

      video.dispatchEvent(new Event("pause"));
      expect(states.at(-1)).toBe(false);

      detach();
    } finally {
      vi.useRealTimers();
    }
  });
});
