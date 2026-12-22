/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { VideoPlaybackProvider } from "@/contexts/video-playback-context";

const playMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(playMock);

function Wrapper({ children }: { children: React.ReactNode }) {
  return <VideoPlaybackProvider>{children}</VideoPlaybackProvider>;
}

describe("VideoWithPoster", () => {
  it("falls back when poster image fails to load", async () => {
    const { VideoWithPoster } = await import("@/components/ui/video-with-poster");

    render(
      <VideoWithPoster
        src="https://example.com/video.mp4"
        posterUrl="https://example.com/poster.jpg"
      />,
      { wrapper: Wrapper }
    );

    const poster = screen.getByAltText("Video thumbnail");
    fireEvent.error(poster);

    expect(screen.queryByAltText("Video thumbnail")).toBeNull();
    expect(screen.getByRole("button", { name: "Play video" })).toBeTruthy();
  });

  it("defaults posters and videos to full-display contain fitting", async () => {
    const { VideoWithPoster } = await import("@/components/ui/video-with-poster");

    render(
      <VideoWithPoster
        src="https://example.com/video.mp4"
        posterUrl="https://example.com/poster.jpg"
      />,
      { wrapper: Wrapper }
    );

    expect(screen.getByAltText("Video thumbnail")).toHaveClass("object-contain");
    expect(screen.getByAltText("Video thumbnail")).toHaveClass("bg-black");

    fireEvent.click(screen.getByRole("button", { name: "Play video" }));
    expect(screen.getByLabelText("Video player")).toHaveClass("object-contain");
  });

  it("shows retry overlay when video fails after activation", async () => {
    const { VideoWithPoster } = await import("@/components/ui/video-with-poster");

    render(
      <VideoWithPoster
        src="https://example.com/video.mp4"
        posterUrl="https://example.com/poster.jpg"
      />,
      { wrapper: Wrapper }
    );

    fireEvent.click(screen.getByRole("button", { name: "Play video" }));

    const video = screen.getByLabelText("Video player");
    expect(video).toHaveAttribute("controlslist", "nodownload");
    expect(fireEvent.contextMenu(video)).toBe(false);
    fireEvent.error(video);
    fireEvent.click(screen.getByRole("button", { name: "Retry playing video" }));
    fireEvent.error(screen.getByLabelText("Video player"));
    expect(screen.queryByRole("link", { name: "Download video" })).toBeNull();

    expect(screen.getByText("Video failed to load")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry playing video" })).toBeTruthy();
  });

  it("renders playsInline for iOS and streams foundation videos directly from R2 CDN", async () => {
    const { VideoWithPoster } = await import("@/components/ui/video-with-poster");
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";

    render(
      <VideoWithPoster
        src={`/api/media/serve/media/${id}`}
        posterUrl="https://example.com/poster.jpg"
      />,
      { wrapper: Wrapper }
    );

    fireEvent.click(screen.getByRole("button", { name: "Play video" }));
    const video = screen.getByLabelText("Video player") as HTMLVideoElement;
    expect(video).toHaveAttribute("playsinline");
    expect(video.getAttribute("src")).toBe(`https://media.verifymzansi.com/media/${id}`);
  });

  it("fits the watermark to a video whose details loaded before the page was ready", async () => {
    const { PostVideo } = await import("@/components/ui/post-video");
    const width = vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(576);
    const height = vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(1024);
    try {
      const { container } = render(<PostVideo src="https://example.com/video.mp4" />);
      const mark = container.querySelector<HTMLElement>("[data-video-watermark]");
      expect(mark?.style.getPropertyValue("--video-ratio")).toBe("0.5625");
    } finally {
      width.mockRestore();
      height.mockRestore();
    }
  });
});
