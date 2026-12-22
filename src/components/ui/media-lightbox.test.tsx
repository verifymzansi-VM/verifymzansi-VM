import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MediaLightbox } from "./media-lightbox";
import { useVideoMuteStore } from "@/stores/video-mute-store";

const items = [
  { url: "https://media.verifymzansi.com/a.jpg", kind: "photo" as const },
  { url: "https://media.verifymzansi.com/clip.mp4", kind: "video" as const },
];

function videoElement() {
  return screen.getByLabelText("Video player") as HTMLVideoElement;
}

describe("MediaLightbox video", () => {
  beforeEach(() => {
    useVideoMuteStore.setState({ isMuted: true });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  });

  it("turns on the sound of the gallery video reached from a photo", () => {
    render(<MediaLightbox items={items} startIndex={0} isOpen onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(videoElement().muted).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /sound on/i }));
    expect(videoElement().muted).toBe(false);
  });

  it("fits the video's box to a portrait video so the controls sit on it", () => {
    render(<MediaLightbox items={items} startIndex={1} isOpen onClose={() => {}} />);
    const box = videoElement().parentElement!;
    expect(box.className).toContain("aspect-video");
    const video = videoElement();
    Object.defineProperty(video, "videoWidth", { value: 720 });
    Object.defineProperty(video, "videoHeight", { value: 1280 });
    fireEvent.loadedMetadata(video);
    expect(box.className).not.toContain("aspect-video");
    expect(box.style.aspectRatio).toMatch(/^0.5625/);
    const mark = box.querySelector<HTMLElement>("[data-video-watermark]")!;
    expect(mark).toHaveTextContent("VerifyMzansi");
    expect(mark).toHaveAttribute("aria-hidden", "true");
    expect(mark.style.getPropertyValue("--video-ratio")).toBe("0.5625");
    expect(box).toContainElement(screen.getByRole("button", { name: /^(Pause|Play)$/ }));
  });

  it("full screen shows the whole gallery, so its own buttons stay", () => {
    const request = vi.fn().mockResolvedValue(undefined);
    const original = HTMLElement.prototype.requestFullscreen;
    HTMLElement.prototype.requestFullscreen = request;
    try {
      render(<MediaLightbox items={items} startIndex={1} isOpen onClose={() => {}} />);
      const webkit = vi.fn();
      Object.assign(videoElement(), { webkitEnterFullscreen: webkit });
      fireEvent.click(screen.getByRole("button", { name: "Fullscreen" }));
      expect(request).toHaveBeenCalledTimes(1);
      const target = request.mock.contexts[0] as HTMLElement;
      expect(target).not.toBe(videoElement());
      expect(target).toContainElement(videoElement());
      expect(target.querySelector("[data-video-watermark]")).toHaveTextContent("VerifyMzansi");
      expect(target).toContainElement(screen.getByRole("button", { name: /sound on/i }));
      expect(target).toContainElement(screen.getByRole("button", { name: "Previous" }));
      expect(webkit).not.toHaveBeenCalled();
      // In full screen the button says it leaves.
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: target });
      act(() => {
        document.dispatchEvent(new Event("fullscreenchange"));
      });
      expect(screen.getByRole("button", { name: "Exit fullscreen" })).toBeInTheDocument();
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
    } finally {
      HTMLElement.prototype.requestFullscreen = original;
    }
  });

  it("uses the phone's own video player only where elements cannot go full screen", () => {
    const original = HTMLElement.prototype.requestFullscreen;
    // @ts-expect-error -- iPhone Safari has no element full screen.
    delete HTMLElement.prototype.requestFullscreen;
    try {
      render(<MediaLightbox items={items} startIndex={1} isOpen onClose={() => {}} />);
      const webkit = vi.fn();
      Object.assign(videoElement(), { webkitEnterFullscreen: webkit });
      fireEvent.click(screen.getByRole("button", { name: "Fullscreen" }));
      expect(webkit).toHaveBeenCalledTimes(1);
    } finally {
      HTMLElement.prototype.requestFullscreen = original;
    }
  });

  it("serves full-resolution original photos in the lightbox instead of .w800.webp thumbnails", () => {
    const mediaId = "0f8fad5b-d9cb-469f-a165-70867728950e";
    render(
      <MediaLightbox
        items={[{ url: `/api/media/serve/media/${mediaId}`, kind: "photo" }]}
        startIndex={0}
        isOpen
        onClose={() => {}}
      />
    );
    const img = screen.getByAltText("Photo 1 of 1") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(`/api/media/serve/media/${mediaId}`);
    expect(img.getAttribute("src")).not.toContain(".w800.webp");
  });

  it("shows a retry state when a non-light video fails to load", () => {
    render(<MediaLightbox items={items} startIndex={1} isOpen onClose={() => {}} />);
    fireEvent.error(videoElement());
    expect(screen.getByText("Video failed to load")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });
});
