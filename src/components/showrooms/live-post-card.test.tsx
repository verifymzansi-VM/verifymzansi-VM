import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVideoMuteStore } from "@/stores/video-mute-store";
import { LivePostCard } from "./live-post-card";
import type { CarouselItem } from "./showroom-card-carousel";

const { playerSpy } = vi.hoisted(() => ({ playerSpy: vi.fn() }));

vi.mock("@/components/ui/video-card-player", () => ({
  VideoCardPlayer: (props: {
    src?: string;
    isVideo?: boolean;
    mode?: string;
    muteControlVisibility?: string;
    onEnded?: () => void;
  }) => {
    playerSpy(props);
    return (
      <button type="button" data-testid="player" onClick={() => props.onEnded?.()}>
        {props.src}
      </button>
    );
  },
}));

const video = (id: string, title: string): CarouselItem => ({
  id,
  type: "listing",
  href: `/listing/${id}`,
  title,
  location: "Durban",
  mediaUrl: `https://media.example/${id}.mp4`,
  mediaKind: "video",
  price: 1500,
});
const photo = (
  id: string,
  title: string,
  type: CarouselItem["type"] = "business"
): CarouselItem => ({
  id,
  type,
  href: `/mzansi-business/${id}`,
  title,
  mediaUrl: `https://media.example/${id}.jpg`,
  mediaKind: "image",
});

function mockReducedMotion(reduce: boolean, touch = false) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("prefers-reduced-motion")
        ? reduce
        : query.includes("hover") && !touch,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }))
  );
}

describe("LivePostCard", () => {
  beforeEach(() => {
    playerSpy.mockClear();
    mockReducedMotion(false);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("plays a video post and moves on when it ends", () => {
    render(<LivePostCard items={[video("a", "First car"), video("b", "Second car")]} />);

    expect(screen.getByText("First car")).toBeInTheDocument();
    expect(screen.getByText("R1 500")).toBeInTheDocument();
    expect(playerSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isVideo: true, mode: "ambient", muteControlVisibility: "hidden" })
    );
    fireEvent.click(screen.getByTestId("player"));
    expect(screen.getByText("Second car")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /view post/i })).toHaveAttribute("href", "/listing/b");
  });

  it("pauses the front video, holding the posts, and plays it again", () => {
    vi.useFakeTimers();
    render(<LivePostCard items={[video("a", "First car"), video("b", "Second car")]} />);

    fireEvent.click(screen.getByRole("button", { name: "Pause video" }));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText("First car")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Play video" }));
    expect(screen.getByRole("button", { name: "Pause video" })).toBeInTheDocument();
  });

  it("leaves play and pause to the player on touch screens", () => {
    mockReducedMotion(false, true);
    render(<LivePostCard items={[video("a", "First car")]} />);
    expect(screen.queryByRole("button", { name: /^(play|pause) video/i })).toBeNull();
    expect(screen.getByRole("button", { name: /turn sound/i })).toBeInTheDocument();
  });

  it("turns the sound on and off with the site-wide sound setting", () => {
    useVideoMuteStore.setState({ isMuted: true });
    render(<LivePostCard items={[video("a", "First car")]} />);

    fireEvent.click(screen.getByRole("button", { name: "Turn sound on" }));
    expect(useVideoMuteStore.getState().isMuted).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Turn sound off" }));
    expect(useVideoMuteStore.getState().isMuted).toBe(true);
  });

  it("shows no video buttons on a photo post", () => {
    render(<LivePostCard items={[photo("a", "Shop A")]} />);
    expect(screen.queryByRole("button", { name: /pause video|sound/i })).toBeNull();
  });

  it("moves to the next photo post after six seconds", () => {
    vi.useFakeTimers();
    render(<LivePostCard items={[photo("a", "Shop A"), photo("b", "Shop B")]} />);
    expect(screen.getByText("Shop A")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /view profile/i })).toHaveAttribute(
      "href",
      "/mzansi-business/a"
    );
    act(() => {
      vi.advanceTimersByTime(6_000);
    });
    expect(screen.getByText("Shop B")).toBeInTheDocument();
  });

  it("picks a post with a marker and steps with the arrow keys", () => {
    render(
      <LivePostCard items={[photo("a", "Shop A"), photo("b", "Shop B"), photo("c", "Shop C")]} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Show post 3 of 3: Shop C" }));
    expect(screen.getByText("Shop C")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show post 3 of 3: Shop C" })).toHaveAttribute(
      "aria-current",
      "true"
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "Show post 3 of 3: Shop C" }), {
      key: "ArrowRight",
    });
    expect(screen.getByText("Shop A")).toBeInTheDocument();
  });

  it("keeps still with reduced motion", () => {
    mockReducedMotion(true);
    vi.useFakeTimers();
    render(<LivePostCard items={[photo("a", "Shop A"), photo("b", "Shop B")]} />);
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByText("Shop A")).toBeInTheDocument();
  });

  it("names the post's area unless a label is given", () => {
    const { unmount } = render(<LivePostCard items={[photo("a", "Shop A")]} />);
    expect(screen.getByText("Mzansi Business")).toBeInTheDocument();
    expect(screen.getByText("ID reviewed")).toBeInTheDocument();
    unmount();
    render(<LivePostCard items={[photo("a", "Shop A")]} label="Featured" />);
    expect(screen.getByText("Featured")).toBeInTheDocument();
  });

  it("shows nothing without posts", () => {
    const { container } = render(<LivePostCard items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
