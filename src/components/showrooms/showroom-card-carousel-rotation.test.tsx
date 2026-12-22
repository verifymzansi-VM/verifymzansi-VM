import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutoplayPolicyProvider } from "@/contexts/autoplay-policy-context";
import { ShowroomCardCarousel, type CarouselItem } from "./showroom-card-carousel";

// Automatic rotation of the desktop showroom (WCAG 2.2.2: it stops for good on
// any interaction and never runs under reduced motion; ARIA carousel pattern:
// announcements are off while the slides change by themselves).

const { reducedMotion } = vi.hoisted(() => ({ reducedMotion: { value: false } }));

vi.mock("@/hooks/use-reduced-motion", () => ({
  useReducedMotion: () => reducedMotion.value,
}));

const { trackCommercialEvents } = vi.hoisted(() => ({ trackCommercialEvents: vi.fn() }));
vi.mock("@/lib/analytics/commercial-events", () => ({ trackCommercialEvents }));

// Ends the front card's video, as the player does; its answer says whether the showroom moved on.
const { front } = vi.hoisted(() => ({ front: { endVideo: (): boolean | void => undefined } }));
vi.mock("@/components/listings/poster-card-shell", () => ({
  PosterCardShell: ({
    href,
    title,
    onVideoEnded,
  }: {
    href: string;
    title: string;
    onVideoEnded?: () => boolean | void;
  }) => {
    if (onVideoEnded) front.endVideo = onVideoEnded;
    return (
      <a href={href} aria-label={`Open ${title}`}>
        {title}
      </a>
    );
  },
}));

const items: CarouselItem[] = [1, 2, 3].map((n) => ({
  id: String(n),
  type: "listing",
  href: `/listing/${n}`,
  title: `Post ${n}`,
  mediaUrl: `/post-${n}.jpg`,
}));

class VisibleIntersectionObserver {
  constructor(callback: IntersectionObserverCallback) {
    callback(
      [{ isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver
    );
  }
  observe() {}
  disconnect() {}
  unobserve() {}
}

function liveRegion() {
  return screen.getByText(/^Slide \d of 3$/);
}

beforeEach(() => {
  reducedMotion.value = false;
  vi.stubGlobal("IntersectionObserver", VisibleIntersectionObserver);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("showroom appearances", () => {
  it("sends each card's appearance once per page load, however often autoplay brings it round", () => {
    trackCommercialEvents.mockClear();
    render(<ShowroomCardCarousel items={items} imageDisplayMs={1_500} surface="showroom:home" />);
    // Three cards, each at the front for 1.5 s: about three full rounds.
    for (let step = 0; step < 56; step += 1)
      act(() => {
        vi.advanceTimersByTime(250);
      });
    const sent = trackCommercialEvents.mock.calls.flatMap(([events]) =>
      (events as Array<{ id: string; type: string }>).filter(
        (event) => event.type === "showroom_appearance"
      )
    );
    expect(sent.map((event) => event.id).sort()).toEqual(["1", "2", "3"]);
  });
});

describe("when the front video ends", () => {
  const endVideo = () => {
    let moved: boolean | void = undefined;
    act(() => {
      moved = front.endVideo();
    });
    return moved;
  };

  it("moves on to the next post while the showroom rotates", () => {
    render(<ShowroomCardCarousel items={items} />);
    expect(endVideo()).toBe(true);
    expect(liveRegion()).toHaveTextContent("Slide 2 of 3");
  });

  it("asks the player to replay on phones and with a single post", () => {
    const { unmount } = render(
      <AutoplayPolicyProvider disableAutoplay>
        <ShowroomCardCarousel items={items} />
      </AutoplayPolicyProvider>
    );
    expect(endVideo()).toBe(false);
    expect(liveRegion()).toHaveTextContent("Slide 1 of 3");
    unmount();
    render(<ShowroomCardCarousel items={items.slice(0, 1)} />);
    expect(endVideo()).toBe(false);
  });
});

describe("showroom rotation", () => {
  it("has no pause button, advances every 6 seconds by default and keeps automatic moves silent", () => {
    render(<ShowroomCardCarousel items={items} />);

    expect(screen.queryByRole("button", { name: /^(Pause|Play) slides$/ })).toBeNull();
    expect(liveRegion()).toHaveAttribute("aria-live", "off");

    act(() => {
      vi.advanceTimersByTime(5_900);
    });
    expect(liveRegion()).toHaveTextContent("Slide 1 of 3");
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(liveRegion()).toHaveTextContent("Slide 2 of 3");
  });

  it("stops for good after an arrow click, and announces again", () => {
    render(<ShowroomCardCarousel items={items} imageDisplayMs={100} />);

    fireEvent.click(screen.getByRole("button", { name: "Next slide" }));
    expect(liveRegion()).toHaveTextContent("Slide 2 of 3");
    expect(liveRegion()).toHaveAttribute("aria-live", "polite");

    act(() => {
      vi.advanceTimersByTime(120_000);
    });
    expect(liveRegion()).toHaveTextContent("Slide 2 of 3");
  });

  it("stops for good after a keyboard move, even once focus and the mouse leave", () => {
    render(<ShowroomCardCarousel items={items} imageDisplayMs={100} />);

    const slides = screen.getByLabelText("Carousel slides");
    fireEvent.focus(slides);
    fireEvent.keyDown(slides, { key: "ArrowRight" });
    fireEvent.blur(slides, { relatedTarget: document.body });
    fireEvent.mouseLeave(slides);
    act(() => {
      vi.advanceTimersByTime(120_000);
    });
    expect(liveRegion()).toHaveTextContent("Slide 2 of 3");
    expect(liveRegion()).toHaveAttribute("aria-live", "polite");
  });

  it("stops for good when the visitor presses play on a card video", () => {
    render(
      <div>
        <ShowroomCardCarousel items={items} imageDisplayMs={100} />
      </div>
    );
    const slides = screen.getByLabelText("Carousel slides");
    const play = document.createElement("button");
    play.setAttribute("aria-label", "Play video");
    slides.appendChild(play);
    fireEvent.click(play);
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(liveRegion()).toHaveTextContent("Slide 1 of 3");
  });

  it("does not stop for hover or focus alone: it only holds while they last", () => {
    render(<ShowroomCardCarousel items={items} imageDisplayMs={100} />);

    const slides = screen.getByLabelText("Carousel slides");
    fireEvent.mouseEnter(slides);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(liveRegion()).toHaveTextContent("Slide 1 of 3");
    fireEvent.mouseLeave(slides);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(liveRegion()).toHaveTextContent("Slide 2 of 3");
  });

  it("keeps holding the slides for keyboard focus when the mouse leaves them", () => {
    render(<ShowroomCardCarousel items={items} imageDisplayMs={100} />);

    const slides = screen.getByLabelText("Carousel slides");
    fireEvent.focus(slides);
    fireEvent.mouseEnter(slides);
    fireEvent.mouseLeave(slides);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(liveRegion()).toHaveTextContent("Slide 1 of 3");
    expect(liveRegion()).toHaveAttribute("aria-live", "polite");
  });

  it("never moves by itself under reduced motion, or with one slide or autoplay disabled", () => {
    const { rerender } = render(
      <AutoplayPolicyProvider disableAutoplay>
        <ShowroomCardCarousel items={items} />
      </AutoplayPolicyProvider>
    );
    expect(liveRegion()).toHaveAttribute("aria-live", "polite");

    reducedMotion.value = true;
    rerender(<ShowroomCardCarousel items={items} imageDisplayMs={100} />);
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(liveRegion()).toHaveTextContent("Slide 1 of 3");
    expect(liveRegion()).toHaveAttribute("aria-live", "polite");
  });
});
