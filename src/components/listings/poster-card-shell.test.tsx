import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PosterCardShell } from "./poster-card-shell";

const { videoCardPlayerMock } = vi.hoisted(() => ({
  videoCardPlayerMock: vi.fn(
    ({
      showPlaybackControl,
      deferVideoLoadUntilPlay,
      fitStrategy,
      disableNativeDrag,
      fallback,
    }: {
      showPlaybackControl?: boolean;
      deferVideoLoadUntilPlay?: boolean;
      fitStrategy?: string;
      disableNativeDrag?: boolean;
      fallback?: React.ReactNode;
    }) => (
      <div
        data-testid="video-player"
        data-controls={showPlaybackControl ? "yes" : "no"}
        data-defer={deferVideoLoadUntilPlay ? "yes" : "no"}
        data-fit={fitStrategy ?? ""}
        data-drag-disabled={disableNativeDrag ? "yes" : "no"}
      >
        {fallback}
      </div>
    )
  ),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    prefetch: _prefetch,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    prefetch?: boolean;
    [key: string]: unknown;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/ui/video-card-player", () => ({
  isVideoUrl: (url?: string | null) => Boolean(url?.endsWith(".mp4")),
  VideoCardPlayer: videoCardPlayerMock,
}));

vi.mock("@/components/ui/video-duration-badge", () => ({
  VideoDurationBadge: () => <div data-testid="video-duration-badge" />,
}));

describe("PosterCardShell", () => {
  it.each(["hero", "showcase"] as const)(
    "counts a %s card video after 2 seconds, then its engaged watch",
    async (cardVariant) => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        json: async () => ({ ok: true, counted: [] }),
      } as Response);
      videoCardPlayerMock.mockImplementationOnce(() => <video src="/clip.mp4" />);
      try {
        const id = crypto.randomUUID();
        const { container, unmount } = render(
          <PosterCardShell
            href={`/listing/${id}`}
            title="Video"
            mediaUrl="/clip.mp4"
            cardVariant={cardVariant}
          />
        );
        expect(fetchSpy).not.toHaveBeenCalled();
        const video = container.querySelector("video")!;
        let now = Date.now();
        const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
        Object.defineProperty(video, "paused", { configurable: true, value: false });
        Object.defineProperty(video, "duration", { configurable: true, value: 10 });
        fireEvent.playing(video);
        expect(fetchSpy).not.toHaveBeenCalled();
        for (let i = 1; i <= 3; i++) {
          now += 1000;
          video.currentTime = i;
          fireEvent.timeUpdate(video);
        }
        await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
        expect(JSON.parse(String(fetchSpy.mock.calls[0]![1]!.body)).events).toEqual([
          expect.objectContaining({ type: "listing", id, source: "video" }),
        ]);
        expect(String(fetchSpy.mock.calls[0]![1]!.body)).not.toContain("engaged");
        // Watching 90% of the 10-second clip records an engaged video view.
        for (let i = 4; i <= 9; i++) {
          now += 1000;
          video.currentTime = i;
          fireEvent.timeUpdate(video);
        }
        clock.mockRestore();
        await vi.waitFor(
          () =>
            expect(fetchSpy).toHaveBeenCalledWith(
              "/api/engagement/view",
              expect.objectContaining({
                body: expect.stringMatching(
                  new RegExp(`"id":"${id}".*"engaged":true|"engaged":true.*"id":"${id}"`)
                ),
              })
            ),
          { timeout: 3000 }
        );
        unmount();
      } finally {
        fetchSpy.mockRestore();
      }
    }
  );

  it("fills homepage cards with media and fades details only during playback", () => {
    const { container } = render(
      <PosterCardShell
        href="/listing/mobile"
        title="Mobile video"
        mediaUrl="/clip.mp4"
        eyebrow="R 123 000"
        location="Durban"
        logoUrl="/logo.png"
        cardVariant="showcase"
        immersive
      />
    );
    const player = screen.getByTestId("video-player");
    const overlay = container.querySelector("[data-card-overlay]");
    expect(container.querySelector("[data-card-metadata]")).toBeNull();
    // Smart fit: fills small crops, letterboxes landscape uploads instead of cropping them.
    expect(player).toHaveAttribute("data-fit", "smart");
    expect(screen.getByRole("link", { name: "Open Mobile video" })).toHaveAttribute(
      "href",
      "/listing/mobile"
    );
    expect(overlay).toHaveClass("opacity-100");
    expect(overlay).toContainElement(screen.getByText("Durban"));
    expect(overlay).toContainElement(screen.getByAltText("Mobile video logo"));
    fireEvent.playing(player);
    expect(overlay).toHaveClass("opacity-0");
    fireEvent.pause(player);
    expect(overlay).toHaveClass("opacity-100");
    fireEvent.playing(player);
    fireEvent.ended(player);
    expect(overlay).toHaveClass("opacity-100");
  });

  it("keeps feed video controls outside navigation links", () => {
    render(<PosterCardShell href="/listing/feed" title="Feed video" mediaUrl="/clip.mp4" />);
    expect(screen.getByTestId("video-player").closest("a")).toBeNull();
    expect(screen.getByRole("link", { name: /Feed video/ })).toHaveAttribute(
      "href",
      "/listing/feed"
    );
  });

  it("opens a video post from one tap anywhere on the card, like a photo post", () => {
    const { container } = render(
      <PosterCardShell
        href="/listing/feed"
        title="Feed video"
        mediaUrl="/clip.mp4"
        statusLabel="New"
        videoDuration={42}
      />
    );
    // One link covers the whole card (media included); there is no second link.
    const links = container.querySelectorAll('a[href="/listing/feed"]');
    expect(links).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Open Feed video" })).toHaveClass(
      "absolute",
      "inset-0"
    );
    // Labels drawn over the media never swallow the tap.
    expect(screen.getByText("New").parentElement).toHaveClass("pointer-events-none");
  });

  it("keeps hero playback controls outside of the full-card link overlay", () => {
    const { container } = render(
      <PosterCardShell
        href="/listing/abc"
        title="Hero video"
        mediaUrl="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        showPlaybackControl
        cardVariant="hero"
        makeEntireCardClickable
      />
    );

    expect(screen.getByRole("link", { name: "Open Hero video" })).toBeInTheDocument();
    const outerLinks = container.querySelectorAll('a[href="/listing/abc"]');
    expect(outerLinks).toHaveLength(1);
    expect(screen.getByTestId("video-player").closest("a")).toBeNull();
  });

  it("disables native drag on hero card links used by the showroom", () => {
    render(
      <PosterCardShell
        href="/listing/hero"
        title="Hero image"
        mediaUrl="https://example.com/poster.jpg"
        cardVariant="hero"
      />
    );

    expect(screen.getByRole("link", { name: /hero image/i })).toHaveAttribute("draggable", "false");
  });

  it("can disable native drag on non-hero cards used by homepage rails", () => {
    render(
      <PosterCardShell
        href="/listing/rail"
        title="Rail image"
        mediaUrl="https://example.com/poster.jpg"
        disableNativeDrag
      />
    );

    expect(screen.getByRole("link", { name: /rail image/i })).toHaveAttribute("draggable", "false");
    expect(screen.getByTestId("video-player")).toHaveAttribute("data-drag-disabled", "yes");
  });

  it("forwards deferred video loading to the media player when requested", () => {
    render(
      <PosterCardShell
        href="/listing/deferred"
        title="Deferred hero"
        mediaUrl="https://example.com/clip.mp4"
        posterUrl="https://example.com/poster.jpg"
        deferVideoLoadUntilPlay
      />
    );

    expect(screen.getByTestId("video-player")).toHaveAttribute("data-defer", "yes");
  });

  it("defaults card media to contain fit so uploads are fully visible", () => {
    render(
      <PosterCardShell
        href="/listing/contain"
        title="Contained card"
        mediaUrl="https://example.com/poster.jpg"
      />
    );

    expect(screen.getByTestId("video-player")).toHaveAttribute("data-fit", "contain");
  });

  it("uses a solid surface for hero showroom cards", () => {
    const { container } = render(
      <PosterCardShell
        href="/listing/solid"
        title="Solid hero"
        mediaUrl="https://example.com/poster.jpg"
        cardVariant="hero"
      />
    );

    const heroCard = container.querySelector('[data-card-variant="hero"]');
    expect(heroCard).toBeTruthy();
    expect(heroCard?.className).toContain("bg-card");
    expect(heroCard?.className).not.toContain("bg-white/95");
    expect(heroCard?.className).not.toContain("backdrop-blur");
  });

  it("keeps non-showroom showcase cards free of a metadata surface", () => {
    const { container } = render(
      <PosterCardShell
        href="/listing/showcase"
        title="Showcase listing"
        mediaUrl="https://example.com/poster.jpg"
        cardVariant="showcase"
      />
    );

    const showcaseCard = container.querySelector('[data-card-variant="showcase"]');
    expect(showcaseCard?.className).toContain("bg-transparent");
    expect(showcaseCard?.className).not.toContain("bg-white/96");
    expect(showcaseCard?.className).not.toContain("backdrop-blur");
    expect(showcaseCard?.querySelector("[data-card-media]")?.className).toContain("rounded-xl");
  });

  it("renders poster cards without a like button overlay", () => {
    render(
      <PosterCardShell
        href="/listing/plain"
        title="Plain card"
        mediaUrl="https://example.com/poster.jpg"
        viewCount={128}
      />
    );

    expect(screen.getByRole("link", { name: /plain card/i })).toHaveAttribute(
      "href",
      "/listing/plain"
    );
    expect(screen.queryByRole("button", { name: /like this card|unlike this card/i })).toBeNull();
  });

  it("shows the quiet logo placeholder, with no text, when the media fails", () => {
    const { container } = render(
      <PosterCardShell
        href="/listing/fallback"
        title="Fallback listing"
        mediaUrl="https://example.com/missing.jpg"
      />
    );

    const placeholder = screen
      .getByTestId("video-player")
      .querySelector("[data-card-media-placeholder]");
    expect(placeholder).not.toBeNull();
    expect(placeholder).toHaveAttribute("aria-hidden", "true");
    expect(placeholder).toHaveTextContent("");
    expect(screen.queryByText("Public preview")).toBeNull();
    expect(screen.getAllByText("Fallback listing")).toHaveLength(1);
    expect(container.querySelector("[data-fallback-caption]")).toBeNull();
  });

  it("shows the same placeholder when a card has no media at all", () => {
    const { container } = render(<PosterCardShell href="/listing/empty" title="Empty listing" />);

    expect(screen.queryByTestId("video-player")).toBeNull();
    expect(container.querySelector("[data-card-media-placeholder]")).not.toBeNull();
    expect(screen.queryByText("No photo yet")).toBeNull();
    expect(screen.getAllByText("Empty listing")).toHaveLength(1);
  });

  it("keeps the Play control on a video card whose stand-in is the placeholder", () => {
    render(
      <PosterCardShell
        href="/tourism-events/fest"
        title="Fest"
        mediaUrl="https://example.com/clip.mp4"
        showPlaybackControl
      />
    );

    const player = screen.getByTestId("video-player");
    expect(player).toHaveAttribute("data-controls", "yes");
    expect(player.querySelector("[data-card-media-placeholder]")).not.toBeNull();
  });
});
