/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { VideoPlaybackProvider } from "@/contexts/video-playback-context";
import { useVideoAutoplayStore } from "@/stores/video-autoplay-store";
import { useVideoFeed } from "./use-video-feed";

vi.mock("./use-reduced-motion", () => ({ useReducedMotion: () => false }));
vi.mock("./use-data-saver", () => ({ useDataSaver: () => false }));
let observers: IntersectionObserverCallback[] = [];
function Probe({
  src = "https://example.com/clip.mp4",
  eligible = true,
  label = "",
}: {
  src?: string;
  eligible?: boolean;
  label?: string;
}) {
  const { videoRef, isPlaying, togglePlayback } = useVideoFeed(src, eligible);
  return (
    <>
      <video ref={videoRef} data-testid={`video${label}`} />
      <button onClick={togglePlayback}>
        {isPlaying ? "Pause" : "Preview"}
        {label}
      </button>
    </>
  );
}
function visibility(ratio: number) {
  act(() => {
    for (const observe of observers) {
      observe(
        [{ isIntersecting: ratio > 0, intersectionRatio: ratio } as IntersectionObserverEntry],
        {} as IntersectionObserver
      );
    }
    vi.advanceTimersByTime(100);
  });
}

describe("touch feed card playback", () => {
  beforeEach(() => {
    observers = [];
    useVideoAutoplayStore.setState({ autoplayEnabled: false });
    vi.useFakeTimers();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      }
    );
    const playing = new WeakSet<HTMLMediaElement>();
    vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (
      this: HTMLMediaElement
    ) {
      return !playing.has(this);
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
      this: HTMLMediaElement
    ) {
      playing.add(this);
      this.dispatchEvent(new Event("play"));
      return Promise.resolve();
    });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
      this: HTMLMediaElement
    ) {
      playing.delete(this);
      this.dispatchEvent(new Event("pause"));
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("never plays or loads a visible card by itself", () => {
    render(
      <VideoPlaybackProvider>
        <Probe />
      </VideoPlaybackProvider>
    );
    visibility(1);
    const video = screen.getByTestId("video");
    expect(video.getAttribute("src")).toBeNull();
    expect(video).toHaveProperty("paused", true);
  });

  it("plays the visible card by itself once the visitor has pressed play", () => {
    useVideoAutoplayStore.setState({ autoplayEnabled: true });
    render(
      <VideoPlaybackProvider>
        <Probe />
      </VideoPlaybackProvider>
    );
    visibility(1);
    expect(screen.getByTestId("video").getAttribute("src")).toBe("https://example.com/clip.mp4");
    expect(screen.getByTestId("video")).toHaveProperty("paused", false);
  });

  it("hands playback to the next focused card after play was pressed", () => {
    const { rerender } = render(
      <VideoPlaybackProvider>
        <Probe label="A" />
        <Probe label="B" src="https://example.com/other.mp4" eligible={false} />
      </VideoPlaybackProvider>
    );
    visibility(0.75);
    fireEvent.click(screen.getByRole("button", { name: "PreviewA" }));
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByTestId("videoA")).toHaveProperty("paused", false);
    rerender(
      <VideoPlaybackProvider>
        <Probe label="A" eligible={false} />
        <Probe label="B" src="https://example.com/other.mp4" />
      </VideoPlaybackProvider>
    );
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByTestId("videoA")).toHaveProperty("paused", true);
    expect(screen.getByTestId("videoB")).toHaveProperty("paused", false);
  });

  it("plays inline when Preview is pressed, and only that card", () => {
    render(
      <VideoPlaybackProvider>
        <Probe label="A" />
        <Probe label="B" src="https://example.com/other.mp4" />
      </VideoPlaybackProvider>
    );
    visibility(0.75);
    fireEvent.click(screen.getByRole("button", { name: "PreviewB" }));
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByTestId("videoB")).toHaveProperty("paused", false);
    expect(screen.getByTestId("videoB").getAttribute("src")).toBe("https://example.com/other.mp4");
    expect(screen.getByTestId("videoA")).toHaveProperty("paused", true);
  });

  it("play turns the shared intent on and pause turns it off for every card", () => {
    render(
      <VideoPlaybackProvider>
        <Probe />
      </VideoPlaybackProvider>
    );
    visibility(0.75);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(useVideoAutoplayStore.getState().autoplayEnabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(useVideoAutoplayStore.getState().autoplayEnabled).toBe(false);
    visibility(1);
    expect(screen.getByTestId("video")).toHaveProperty("paused", true);
  });

  it("keeps a preview playing while the card stays in view", () => {
    render(
      <VideoPlaybackProvider>
        <Probe />
      </VideoPlaybackProvider>
    );
    visibility(0.75);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    visibility(0.5);
    expect(screen.getByTestId("video")).toHaveProperty("paused", false);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(screen.getByTestId("video")).toHaveProperty("paused", true);
  });

  it("keeps a pressed card playing over a more visible one until it was half on screen", () => {
    render(
      <VideoPlaybackProvider>
        <Probe label="A" />
        <Probe label="B" src="https://example.com/other.mp4" />
      </VideoPlaybackProvider>
    );
    const show = (index: number, ratio: number) =>
      act(() => {
        observers[index]!(
          [{ isIntersecting: true, intersectionRatio: ratio } as IntersectionObserverEntry],
          {} as IntersectionObserver
        );
        vi.advanceTimersByTime(200);
      });
    show(0, 0.4);
    show(1, 1);
    fireEvent.click(screen.getByRole("button", { name: "PreviewA" }));
    show(0, 0.45);
    expect(screen.getByTestId("videoA")).toHaveProperty("paused", false);
    show(0, 0.8);
    show(0, 0.4);
    expect(screen.getByTestId("videoA")).toHaveProperty("paused", true);
    expect(screen.getByTestId("videoB")).toHaveProperty("paused", false);
  });

  it("stops below 25 percent visibility and plays again when back in view", () => {
    render(
      <VideoPlaybackProvider>
        <Probe />
      </VideoPlaybackProvider>
    );
    visibility(0.75);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    visibility(0.2);
    expect(screen.getByTestId("video")).toHaveProperty("paused", true);
    visibility(0.75);
    expect(screen.getByTestId("video")).toHaveProperty("paused", false);
  });

  it("stops a preview when the card is no longer the focused card of its rail", () => {
    const { rerender } = render(
      <VideoPlaybackProvider>
        <Probe />
      </VideoPlaybackProvider>
    );
    visibility(0.75);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(screen.getByTestId("video")).toHaveProperty("paused", false);
    rerender(
      <VideoPlaybackProvider>
        <Probe eligible={false} />
      </VideoPlaybackProvider>
    );
    expect(screen.getByTestId("video")).toHaveProperty("paused", true);
  });

  it("loads the replacement source when a reused card is previewed", () => {
    const { rerender } = render(
      <VideoPlaybackProvider>
        <Probe />
      </VideoPlaybackProvider>
    );
    rerender(
      <VideoPlaybackProvider>
        <Probe src="https://example.com/new.mp4" />
      </VideoPlaybackProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(screen.getByTestId("video").getAttribute("src")).toBe("https://example.com/new.mp4");
  });
});
