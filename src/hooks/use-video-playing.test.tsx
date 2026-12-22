/** @vitest-environment jsdom */
import { useRef } from "react";
import { act, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { useVideoPlaying } from "./use-video-playing";

function Probe({ src }: { src?: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const playing = useVideoPlaying(videoRef, src);
  return (
    <>
      {src ? <video ref={videoRef} data-testid="video" /> : null}
      <p>{playing ? "playing" : "stopped"}</p>
    </>
  );
}

function setPaused(video: HTMLElement, paused: boolean, event: string) {
  Object.defineProperty(video, "paused", { configurable: true, value: paused });
  act(() => {
    video.dispatchEvent(new Event(event));
  });
}

it("follows a video that appears after the first render", () => {
  const { rerender } = render(<Probe />);
  rerender(<Probe src="/clip.mp4" />);
  setPaused(screen.getByTestId("video"), false, "play");
  expect(screen.getByText("playing")).toBeInTheDocument();
  setPaused(screen.getByTestId("video"), true, "pause");
  expect(screen.getByText("stopped")).toBeInTheDocument();
});

it("notices a video stopped by loading another file, which sends no pause event", () => {
  render(<Probe src="/clip.mp4" />);
  setPaused(screen.getByTestId("video"), false, "playing");
  setPaused(screen.getByTestId("video"), true, "emptied");
  expect(screen.getByText("stopped")).toBeInTheDocument();
});

it("starts from stopped when the video is taken away", () => {
  const { rerender } = render(<Probe src="/clip.mp4" />);
  setPaused(screen.getByTestId("video"), false, "play");
  rerender(<Probe />);
  expect(screen.getByText("stopped")).toBeInTheDocument();
});
