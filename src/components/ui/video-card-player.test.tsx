/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useVideoAutoplayStore } from "@/stores/video-autoplay-store";

const {
  useVideoVisibilityMock,
  useVideoHoverMock,
  useHoverCapabilityMock,
  useVideoFeedMock,
  useGlobalMuteMock,
} = vi.hoisted(() => ({
  useVideoVisibilityMock: vi.fn(),
  useVideoHoverMock: vi.fn(),
  useHoverCapabilityMock: vi.fn(),
  useVideoFeedMock: vi.fn(),
  useGlobalMuteMock: vi.fn(),
}));

vi.mock("next/image", () => ({
  default: ({
    src,
    alt,
    fill: _fill,
    sizes: _sizes,
    priority: _priority,
    ...props
  }: Record<string, unknown> & { src: string; alt: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...props} />
  ),
}));

vi.mock("@/hooks/use-video-visibility", () => ({
  useVideoVisibility: useVideoVisibilityMock,
}));

vi.mock("@/hooks/use-video-hover", () => ({
  useVideoHover: useVideoHoverMock,
}));

vi.mock("@/hooks/use-hover-capability", () => ({
  useHoverCapability: useHoverCapabilityMock,
}));

vi.mock("@/hooks/use-video-feed", () => ({
  useVideoFeed: useVideoFeedMock,
}));

vi.mock("@/hooks/use-global-mute", () => ({
  useGlobalMute: useGlobalMuteMock,
}));

const { RetryOnceImage, VideoCardPlayer } = await import("./video-card-player");

/** Makes exactly the given media queries match (all others do not). */
function setMatchingMediaQueries(queries: string[]) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: queries.includes(query),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

/** Turns the browser's Save-Data setting on or off for one test. */
function setSaveData(saveData: boolean) {
  Object.defineProperty(navigator, "connection", {
    configurable: true,
    value: saveData ? { saveData: true } : undefined,
  });
}

describe("VideoCardPlayer", () => {
  it("shows photos before load handlers run and preserves them when carousel controls change", () => {
    const { rerender, container } = render(
      <VideoCardPlayer src="/photo.jpg" alt="Photo" showPlaybackControl={false} />
    );
    const image = screen.getByAltText("Photo");
    expect(image).not.toHaveClass("opacity-0");
    expect(container.querySelector(".skeleton-shimmer")).toBeNull();
    rerender(<VideoCardPlayer src="/photo.jpg" alt="Photo" showPlaybackControl />);
    expect(screen.getByAltText("Photo")).toBe(image);
  });

  it.each(["interactive", "hover"] as const)(
    "preserves the decoded frame when a %s preview is paused",
    (mode) => {
      render(
        <VideoCardPlayer
          src="https://example.com/clip.mp4"
          posterUrl="https://example.com/poster.jpg"
          alt="Clip"
          mode={mode}
        />
      );
      const video = document.querySelector("video")!;
      fireEvent.play(video);
      fireEvent.playing(video);
      fireEvent.pause(video);
      expect(video.className).toContain("opacity-100");
      expect(screen.getByAltText("Clip").className).toContain("opacity-0");
    }
  );

  it.each([false, true])(
    "omits desktop playback controls while hover playing is %s",
    (isPlaying) => {
      useVideoHoverMock.mockReturnValue({
        videoRef: { current: null },
        containerRef: { current: null },
        reducedMotion: false,
        isHovering: isPlaying,
        isPlaying,
        togglePlayback: vi.fn(),
      });
      render(<VideoCardPlayer src="https://example.com/clip.mp4" mode="hover" />);
      expect(screen.queryByRole("button", { name: /play|pause/i })).toBeNull();
    }
  );

  it("lets playing mobile media open its profile and confines playback changes to pause", () => {
    const togglePlayback = vi.fn();
    const openProfile = vi.fn((event: React.MouseEvent) => event.preventDefault());
    useHoverCapabilityMock.mockReturnValue(false);
    useVideoFeedMock.mockReturnValue({
      videoRef: { current: null },
      isPlaying: true,
      togglePlayback,
      reducedMotion: false,
    });
    render(
      <a href="/profile/example" onClick={openProfile}>
        <VideoCardPlayer
          src="https://example.com/clip.mp4"
          mode="hover"
          muteControlVisibility="always"
        />
      </a>
    );
    expect(screen.queryByRole("button", { name: "Pause video preview" })).toBeNull();
    fireEvent.click(document.querySelector("video")!);
    expect(openProfile).toHaveBeenCalledOnce();
    expect(togglePlayback).not.toHaveBeenCalled();
    openProfile.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Pause video" }));
    expect(togglePlayback).toHaveBeenCalledOnce();
    expect(openProfile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Turn sound on" }));
    expect(openProfile).not.toHaveBeenCalled();
    expect(togglePlayback).toHaveBeenCalledOnce();
  });

  it("offers manual hover playback when automatic motion is disabled", () => {
    const togglePlayback = vi.fn();
    useVideoHoverMock.mockReturnValue({
      videoRef: { current: null },
      containerRef: { current: null },
      reducedMotion: true,
      isHovering: false,
      isPlaying: false,
      togglePlayback,
    });
    render(<VideoCardPlayer src="https://example.com/clip.mp4" mode="hover" />);
    fireEvent.click(screen.getByRole("button", { name: "Play video" }));
    expect(togglePlayback).toHaveBeenCalledOnce();
  });

  it("keeps a pause control available while reduced-motion hover playback is active", () => {
    const togglePlayback = vi.fn();
    useVideoHoverMock.mockReturnValue({
      videoRef: { current: null },
      containerRef: { current: null },
      reducedMotion: true,
      isHovering: false,
      isPlaying: true,
      togglePlayback,
    });
    render(<VideoCardPlayer src="https://example.com/clip.mp4" mode="hover" />);
    fireEvent.click(screen.getByRole("button", { name: "Pause video" }));
    expect(togglePlayback).toHaveBeenCalledOnce();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    useVideoAutoplayStore.setState({ autoplayEnabled: false });
    useHoverCapabilityMock.mockReturnValue(true);
    useVideoVisibilityMock.mockReturnValue({
      videoRef: { current: null },
      reducedMotion: false,
    });
    useVideoHoverMock.mockReturnValue({
      videoRef: { current: null },
      containerRef: { current: null },
      reducedMotion: false,
      isHovering: false,
    });
    useVideoFeedMock.mockReturnValue({
      videoRef: { current: null },
      isPlaying: false,
      isPausedByUser: false,
      togglePlayback: vi.fn(),
      reducedMotion: false,
    });
    useGlobalMuteMock.mockReturnValue({
      isMuted: true,
      toggleMute: vi.fn(),
      setMuted: vi.fn(),
    });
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

  it("renders ambient video previews muted with a persistent mute control", () => {
    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        muteControlVisibility="always"
      />
    );

    const video = document.querySelector("video");
    expect(video).toBeTruthy();
    expect((video as HTMLVideoElement).muted).toBe(true);
    expect(screen.getByRole("button", { name: "Turn sound on" })).toBeTruthy();
  });

  it("keeps the poster visible for reduced-motion users in ambient mode", () => {
    useVideoVisibilityMock.mockReturnValue({
      videoRef: { current: null },
      reducedMotion: true,
    });

    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        muteControlVisibility="always"
      />
    );

    expect(screen.getByAltText("Clip")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders images with full-display contain styling by default", () => {
    render(<VideoCardPlayer src="https://example.com/photo.jpg" alt="Photo" mode="ambient" />);

    expect(screen.getByAltText("Photo")).toHaveClass("object-contain");
    expect(screen.getByAltText("Photo")).toHaveAttribute("data-media-fit", "smart");
  });

  it("disables native dragging on showroom media surfaces when requested", () => {
    const { rerender } = render(
      <VideoCardPlayer
        src="https://example.com/photo.jpg"
        alt="Photo"
        mode="ambient"
        disableNativeDrag
      />
    );

    expect(screen.getByAltText("Photo")).toHaveAttribute("draggable", "false");

    rerender(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        disableNativeDrag
      />
    );

    expect(screen.getByAltText("Clip")).toHaveAttribute("draggable", "false");
    expect(document.querySelector("video")).toHaveAttribute("draggable", "false");
  });

  it("falls back to touch-friendly ambient behavior when hover is unavailable", () => {
    useHoverCapabilityMock.mockReturnValue(false);

    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="hover"
        muteControlVisibility="always"
      />
    );

    expect(useVideoHoverMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Turn sound on" })).toBeTruthy();
  });

  it("renders a play/pause toggle for ambient videos when requested", () => {
    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        showPlaybackControl
      />
    );

    expect(screen.getByRole("button", { name: /play video/i })).toBeTruthy();
    act(() => {
      void document.querySelector("video")!.play();
    });
    expect(screen.getByRole("button", { name: /pause video/i })).toBeTruthy();
  });

  it("keeps ambient hero videos poster-only until playback is requested", () => {
    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        showPlaybackControl
        deferVideoLoadUntilPlay
      />
    );

    expect(useVideoVisibilityMock).toHaveBeenCalledWith(undefined, false, false);
    expect(screen.getByRole("button", { name: /play video/i })).toBeTruthy();
  });

  it("notifies callers when the ambient playback control pauses and resumes video", () => {
    const onPlaybackStateChange = vi.fn();

    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        showPlaybackControl
        onPlaybackStateChange={onPlaybackStateChange}
      />
    );

    act(() => {
      void document.querySelector("video")!.play();
    });
    fireEvent.click(screen.getByRole("button", { name: /pause video/i }));
    expect(onPlaybackStateChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole("button", { name: /play video/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /play video/i }));
    expect(onPlaybackStateChange).toHaveBeenCalledWith(true);
    expect(screen.getByRole("button", { name: /pause video/i })).toBeTruthy();
  });

  it("switches extreme images to smart-fit presentation", () => {
    render(
      <VideoCardPlayer
        src="https://example.com/photo.jpg"
        alt="Photo"
        mode="ambient"
        fitStrategy="smart"
      />
    );

    const image = screen.getByAltText("Photo");
    Object.defineProperty(image, "naturalWidth", { configurable: true, value: 600 });
    Object.defineProperty(image, "naturalHeight", { configurable: true, value: 1800 });

    fireEvent.load(image);

    expect(screen.getByAltText("Photo")).toHaveAttribute("data-media-fit", "smart");
    expect(screen.getByAltText("Photo")).toHaveClass("object-contain");
    expect(screen.getByAltText("Photo").className).not.toContain(
      "drop-shadow-[0_20px_50px_rgba(15,23,42,0.4)]"
    );
  });

  it("applies smart-fit to video posters when the media would crop too aggressively", () => {
    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        fitStrategy="smart"
        muteControlVisibility="always"
      />
    );

    const poster = screen.getByAltText("Clip");
    Object.defineProperty(poster, "naturalWidth", { configurable: true, value: 2200 });
    Object.defineProperty(poster, "naturalHeight", { configurable: true, value: 900 });

    fireEvent.load(poster);

    expect(screen.getByAltText("Clip")).toHaveAttribute("data-media-fit", "smart");
    expect(screen.getByAltText("Clip")).toHaveClass("object-contain");
    expect(screen.getByAltText("Clip").className).not.toContain(
      "drop-shadow-[0_20px_50px_rgba(15,23,42,0.4)]"
    );
  });

  it("uses known media dimensions to apply smart-fit before poster load", () => {
    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        fitStrategy="smart"
        mediaWidth={2048}
        mediaHeight={768}
      />
    );

    const poster = screen.getByAltText("Clip");

    expect(poster).toHaveAttribute("data-media-fit", "smart");
    expect(poster).toHaveClass("object-contain");
  });

  it("applies smart-fit to video elements after metadata establishes an extreme aspect ratio", () => {
    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        alt="Clip"
        mode="ambient"
        fitStrategy="smart"
      />
    );

    const video = document.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video, "videoWidth", { configurable: true, value: 600 });
    Object.defineProperty(video, "videoHeight", { configurable: true, value: 1800 });

    fireEvent(video, new Event("loadedmetadata"));

    expect(video).toHaveAttribute("data-media-fit", "smart");
    expect(video).toHaveClass("object-contain");
    expect(video.className).not.toContain("drop-shadow-[0_20px_50px_rgba(15,23,42,0.4)]");
  });

  it("keeps the playback toggle accessible for reduced-motion users and starts paused", () => {
    setMatchingMediaQueries(["(prefers-reduced-motion: reduce)"]);
    onTestFinished(() => setMatchingMediaQueries([]));

    useVideoVisibilityMock.mockReturnValue({
      videoRef: { current: null },
      reducedMotion: true,
    });

    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        showPlaybackControl
      />
    );

    expect(screen.getByRole("button", { name: /play video/i })).toBeTruthy();
  });

  it("calls the global toggleMute when the mute button is clicked", () => {
    const toggleMute = vi.fn();
    useGlobalMuteMock.mockReturnValue({
      isMuted: true,
      toggleMute,
      setMuted: vi.fn(),
    });

    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        muteControlVisibility="always"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Turn sound on" }));
    expect(toggleMute).toHaveBeenCalledTimes(1);
  });

  it("shows unmuted icon when global mute state is false", () => {
    useGlobalMuteMock.mockReturnValue({
      isMuted: false,
      toggleMute: vi.fn(),
      setMuted: vi.fn(),
    });

    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        muteControlVisibility="always"
      />
    );

    expect(screen.getByRole("button", { name: "Turn sound off" })).toBeTruthy();
  });

  it("shows poster overlay when ambient video is not playing", () => {
    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        showPlaybackControl
      />
    );

    // Video starts paused — poster should be visible (opacity-100)
    const poster = screen.getByAltText("Clip");
    expect(poster.className).toContain("opacity-100");
  });

  it("shows the first loaded video frame when a video card has no poster", () => {
    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        alt="Clip"
        mode="ambient"
        showPlaybackControl
        fallback={<div>Fallback media</div>}
      />
    );

    const video = document.querySelector("video") as HTMLVideoElement;
    expect(video).toHaveAttribute("preload", "metadata");
    expect(video.className).toContain("opacity-0");
    expect(screen.getByTestId("media-fallback")).toHaveTextContent("Fallback media");

    fireEvent(video, new Event("loadeddata"));

    expect(video.className).toContain("opacity-100");
    expect(screen.queryByTestId("media-fallback")).toBeNull();
  });

  describe("a picture that fails is asked for once more before the stand-in", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("recovers when the second request works", () => {
      render(
        <VideoCardPlayer
          src="https://example.com/photo.jpg"
          alt="Photo"
          mode="ambient"
          fallback={<div>Fallback media</div>}
        />
      );

      fireEvent.error(screen.getByAltText("Photo"));
      expect(screen.queryByAltText("Photo")).toBeNull();
      expect(screen.queryByTestId("media-fallback")).toBeNull();

      act(() => vi.advanceTimersByTime(1000));

      expect(screen.getByAltText("Photo")).toHaveAttribute("src", "https://example.com/photo.jpg");
      expect(screen.queryByTestId("media-fallback")).toBeNull();
    });

    it("shows the stand-in after the retry fails, and does not try again", () => {
      render(
        <VideoCardPlayer
          src="https://example.com/photo.jpg"
          alt="Photo"
          mode="ambient"
          fallback={<div>Fallback media</div>}
        />
      );

      fireEvent.error(screen.getByAltText("Photo"));
      act(() => vi.advanceTimersByTime(1000));
      fireEvent.error(screen.getByAltText("Photo"));

      expect(screen.getByTestId("media-fallback")).toHaveTextContent("Fallback media");
      act(() => vi.advanceTimersByTime(5000));
      expect(screen.queryByAltText("Photo")).toBeNull();
      expect(screen.getByTestId("media-fallback")).toBeInTheDocument();
    });

    it("gives a new picture its own retry when src changes", () => {
      const onError = vi.fn();
      const { rerender } = render(
        <RetryOnceImage src="https://example.com/a.jpg" alt="Photo" onError={onError} />
      );

      fireEvent.error(screen.getByAltText("Photo"));
      act(() => vi.advanceTimersByTime(1000));
      rerender(<RetryOnceImage src="https://example.com/b.jpg" alt="Photo" onError={onError} />);

      fireEvent.error(screen.getByAltText("Photo"));
      expect(onError).not.toHaveBeenCalled();
      expect(screen.queryByAltText("Photo")).toBeNull();

      act(() => vi.advanceTimersByTime(1000));
      expect(screen.getByAltText("Photo")).toHaveAttribute("src", "https://example.com/b.jpg");
      fireEvent.error(screen.getByAltText("Photo"));
      expect(onError).toHaveBeenCalledTimes(1);
    });

    it("keeps the showroom Play button usable over the stand-in when a poster fails", () => {
      const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
      onTestFinished(() => play.mockRestore());
      render(
        <VideoCardPlayer
          src="https://example.com/clip.mp4"
          posterUrl="https://example.com/poster.jpg"
          alt="Clip"
          mode="ambient"
          showPlaybackControl
          deferVideoLoadUntilPlay
          fallback={<div>Fallback media</div>}
        />
      );

      fireEvent.error(screen.getByAltText("Clip"));
      act(() => vi.advanceTimersByTime(1000));
      fireEvent.error(screen.getByAltText("Clip"));

      expect(screen.getByTestId("media-fallback")).toHaveTextContent("Fallback media");
      fireEvent.click(screen.getByRole("button", { name: "Play video" }));
      expect(play).toHaveBeenCalledTimes(1);
      expect(document.querySelector("video")).toHaveAttribute(
        "src",
        "https://example.com/clip.mp4"
      );
    });
  });

  it("renders the provided fallback when a video cannot be loaded", () => {
    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        showPlaybackControl
        fallback={<div>Fallback media</div>}
      />
    );

    fireEvent.error(document.querySelector("video") as HTMLVideoElement);

    expect(screen.getByTestId("media-fallback")).toHaveTextContent("Fallback media");
  });

  it("does not call a video unavailable while a missing light copy switches to HD", () => {
    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
      />
    );
    const video = document.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video, "currentSrc", {
      configurable: true,
      value: "https://media.verifymzansi.com/media/0f8fad5b-d9cb-469f-a165-70867728950e.light.mp4",
    });
    fireEvent.error(video);
    expect(screen.queryByTestId("media-fallback")).toBeNull();
    expect(document.querySelector("video")).toBeInTheDocument();
  });

  it.each([
    ["plays an ended video again when its card stays", false, 1],
    ["leaves an ended video when the showroom moves on", true, 0],
  ])("%s", (_name, moved, plays) => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    onTestFinished(() => play.mockRestore());
    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        alt="Clip"
        mode="ambient"
        onEnded={() => moved}
      />
    );
    play.mockClear();
    fireEvent.ended(document.querySelector("video") as HTMLVideoElement);
    expect(play).toHaveBeenCalledTimes(plays);
  });

  describe("sticky showroom autoplay", () => {
    const stickyShowroomCard = (
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        showPlaybackControl
        stickyAutoplay
        deferVideoLoadUntilPlay
      />
    );

    it("starts paused by default until the user presses play", () => {
      render(stickyShowroomCard);
      expect(useVideoAutoplayStore.getState().autoplayEnabled).toBe(false);
      expect(useVideoVisibilityMock.mock.calls.at(-1)).toEqual([undefined, false, false]);
    });

    it("auto-plays the next showroom card after the user pressed play", () => {
      const { unmount } = render(stickyShowroomCard);

      fireEvent.click(screen.getByRole("button", { name: "Play video" }));
      expect(useVideoAutoplayStore.getState().autoplayEnabled).toBe(true);

      // The next showroom card loads and auto-plays on its own.
      unmount();
      render(stickyShowroomCard);
      expect(useVideoVisibilityMock.mock.calls.at(-1)).toEqual([
        "https://example.com/clip.mp4",
        true,
        true,
      ]);
    });

    it("stops auto-playing cards after the user presses pause", () => {
      const { unmount } = render(stickyShowroomCard);

      fireEvent.click(screen.getByRole("button", { name: "Play video" }));
      expect(useVideoAutoplayStore.getState().autoplayEnabled).toBe(true);

      // Press pause while the card is playing.
      const video = document.querySelector("video")!;
      fireEvent.play(video);
      fireEvent.click(screen.getByRole("button", { name: "Pause video" }));
      expect(useVideoAutoplayStore.getState().autoplayEnabled).toBe(false);

      // The next showroom card starts paused again.
      unmount();
      render(stickyShowroomCard);
      expect(useVideoVisibilityMock.mock.calls.at(-1)).toEqual([undefined, false, false]);
    });

    it("follows play and pause pressed on another card while mounted", () => {
      render(stickyShowroomCard);

      act(() => useVideoAutoplayStore.getState().setAutoplayEnabled(true));
      expect(useVideoVisibilityMock.mock.calls.at(-1)).toEqual([
        "https://example.com/clip.mp4",
        true,
        true,
      ]);

      act(() => useVideoAutoplayStore.getState().setAutoplayEnabled(false));
      expect(useVideoVisibilityMock.mock.calls.at(-1)?.[1]).toBe(false);
    });

    it.each([
      ["Save-Data is on", () => setSaveData(true)],
      [
        "the visitor prefers reduced data",
        () => setMatchingMediaQueries(["(prefers-reduced-data: reduce)"]),
      ],
      [
        "the visitor prefers reduced motion",
        () => setMatchingMediaQueries(["(prefers-reduced-motion: reduce)"]),
      ],
    ])("never plays the showroom card by itself when %s", (_label, applyPreference) => {
      onTestFinished(() => {
        setSaveData(false);
        setMatchingMediaQueries([]);
      });
      useVideoAutoplayStore.setState({ autoplayEnabled: true });
      applyPreference();

      render(stickyShowroomCard);
      expect(useVideoVisibilityMock.mock.calls.at(-1)).toEqual([undefined, false, false]);

      // A press on another card does not start it either.
      act(() => useVideoAutoplayStore.getState().setAutoplayEnabled(false));
      act(() => useVideoAutoplayStore.getState().setAutoplayEnabled(true));
      expect(useVideoVisibilityMock.mock.calls.at(-1)).toEqual([undefined, false, false]);

      // An explicit press on Play still works.
      fireEvent.click(screen.getByRole("button", { name: "Play video" }));
      expect(useVideoVisibilityMock.mock.calls.at(-1)).toEqual([
        "https://example.com/clip.mp4",
        true,
        true,
      ]);
    });

    it("does not link non-showroom cards to the sticky intent", () => {
      render(
        <VideoCardPlayer
          src="https://example.com/clip.mp4"
          posterUrl="https://example.com/poster.jpg"
          alt="Clip"
          mode="ambient"
          showPlaybackControl
          deferVideoLoadUntilPlay
        />
      );
      fireEvent.click(screen.getByRole("button", { name: "Play video" }));
      expect(useVideoAutoplayStore.getState().autoplayEnabled).toBe(false);
    });
  });
});

describe("one tap opens a video card on touch screens", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useHoverCapabilityMock.mockReturnValue(false);
    useGlobalMuteMock.mockReturnValue({ isMuted: true, toggleMute: vi.fn() });
  });

  function renderFeedCardInLink(togglePlayback = vi.fn()) {
    useVideoFeedMock.mockReturnValue({
      videoRef: { current: null },
      isPlaying: false,
      togglePlayback,
      reducedMotion: true,
    });
    const openPost = vi.fn((event: React.MouseEvent) => event.preventDefault());
    render(
      <a href="/profile/example" onClick={openPost}>
        <VideoCardPlayer
          src="https://example.com/clip.mp4"
          posterUrl="https://example.com/poster.jpg"
          alt="Clip"
          mode="hover"
          muteControlVisibility="always"
        />
      </a>
    );
    return { openPost, togglePlayback };
  }

  it("lets a tap on the card open the post instead of playing", () => {
    const { openPost, togglePlayback } = renderFeedCardInLink();

    // No card-wide play target any more.
    expect(screen.queryByRole("button", { name: "Play video" })).toBeNull();
    fireEvent.click(screen.getByAltText("Clip"));
    fireEvent.click(document.querySelector("video")!);
    expect(openPost).toHaveBeenCalledTimes(2);
    expect(togglePlayback).not.toHaveBeenCalled();
  });

  it("plays inline from a round icon-only play button of at least 44 px", () => {
    const { openPost, togglePlayback } = renderFeedCardInLink();

    const preview = screen.getByRole("button", { name: "Play video: Clip" });
    expect(preview.tagName).toBe("BUTTON");
    expect(preview).toHaveTextContent("");
    expect(preview).toHaveClass("h-12", "w-12", "rounded-full");

    fireEvent.click(preview);
    expect(togglePlayback).toHaveBeenCalledOnce();
    expect(openPost).not.toHaveBeenCalled();
  });

  it("swaps the play button for Pause while the video plays", () => {
    const togglePlayback = vi.fn();
    useVideoFeedMock.mockReturnValue({
      videoRef: { current: null },
      isPlaying: true,
      togglePlayback,
      reducedMotion: true,
    });
    render(<VideoCardPlayer src="https://example.com/clip.mp4" alt="Clip" mode="hover" />);
    expect(screen.queryByRole("button", { name: /^play video/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pause video" }));
    expect(togglePlayback).toHaveBeenCalledOnce();
  });
});

describe("mobile playback controls", () => {
  it("offers pause and mute after manual playback with reduced motion", () => {
    const togglePlayback = vi.fn();
    useHoverCapabilityMock.mockReturnValue(false);
    useVideoFeedMock.mockReturnValue({
      videoRef: { current: null },
      isPlaying: true,
      togglePlayback,
      reducedMotion: true,
    });
    render(
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        mode="ambient"
        muteControlVisibility="always"
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Pause video" }));
    expect(togglePlayback).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Turn sound on" })).toBeTruthy();
  });
});

describe("hydration-safe initial playback state", () => {
  const originalMatchMedia = window.matchMedia;

  function setReducedMotion(matches: boolean) {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: matches && query === "(prefers-reduced-motion: reduce)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    useVideoAutoplayStore.setState({ autoplayEnabled: false });
    useHoverCapabilityMock.mockReturnValue(true);
    useVideoVisibilityMock.mockReturnValue({ videoRef: { current: null }, reducedMotion: false });
    useGlobalMuteMock.mockReturnValue({ isMuted: true, toggleMute: vi.fn() });
  });

  afterEach(() => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
    useVideoAutoplayStore.setState({ autoplayEnabled: false });
  });

  async function expectHydratesCleanly(element: React.ReactElement, applyClientPrefs: () => void) {
    const { renderToString } = await import("react-dom/server");
    const { hydrateRoot } = await import("react-dom/client");
    // Server defaults: no persisted sticky intent, no reduced motion.
    setReducedMotion(false);
    useVideoAutoplayStore.setState({ autoplayEnabled: false });
    const html = renderToString(element);
    // Only record the client renders from here on.
    useVideoVisibilityMock.mockClear();

    applyClientPrefs();
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);
    const recoverable = vi.fn();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(container, element, { onRecoverableError: recoverable });
    });
    // React never serialises the `muted` attribute on the server (known React
    // behaviour, unrelated to this component's state), so ignore that one
    // attribute and fail on any other mismatched attribute or structure.
    const mismatchedLines = consoleError.mock.calls
      .filter((args) => String(args[0]).toLowerCase().includes("hydrat"))
      .flatMap((args) => args.slice(1).map(String).join("\n").split("\n"))
      .filter((line) => /^\s*[+-]\s/.test(line) && !/^\s*[+-]\s+muted=/.test(line));
    consoleError.mockRestore();
    expect(recoverable).not.toHaveBeenCalled();
    expect(mismatchedLines).toEqual([]);
    return { container, cleanup: () => act(() => root?.unmount()) };
  }

  it("first render matches the server default for reduced-motion users, then pauses", async () => {
    const element = (
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        showPlaybackControl
      />
    );
    const { container, cleanup } = await expectHydratesCleanly(element, () =>
      setReducedMotion(true)
    );
    // Server-safe first render: not paused (autoplay requested) ...
    expect(useVideoVisibilityMock.mock.calls[0]?.[1]).toBe(true);
    // ... then the reduced-motion preference applies after mount.
    expect(useVideoVisibilityMock.mock.calls.at(-1)?.[1]).toBe(false);
    expect(container.querySelector('button[aria-label="Play video"]')).not.toBeNull();
    await cleanup();
  });

  it("first render matches the server default when sticky autoplay is persisted", async () => {
    const element = (
      <VideoCardPlayer
        src="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        alt="Clip"
        mode="ambient"
        showPlaybackControl
        stickyAutoplay
        deferVideoLoadUntilPlay
      />
    );
    const { cleanup } = await expectHydratesCleanly(element, () =>
      useVideoAutoplayStore.setState({ autoplayEnabled: true })
    );
    expect(useVideoVisibilityMock.mock.calls[0]).toEqual([undefined, false, false]);
    expect(useVideoVisibilityMock.mock.calls.at(-1)).toEqual([
      "https://example.com/clip.mp4",
      true,
      true,
    ]);
    await cleanup();
  });
});
