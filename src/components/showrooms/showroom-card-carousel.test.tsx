import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { AutoplayPolicyProvider } from "@/contexts/autoplay-policy-context";
import {
  ShowroomCardCarousel,
  type CarouselItem,
  type ShowroomDecorativeBackground,
} from "./showroom-card-carousel";

vi.mock("@/hooks/use-reduced-motion", () => ({
  useReducedMotion: () => false,
}));

vi.mock("@/components/listings/poster-card-shell", () => ({
  PosterCardShell: ({
    href,
    title,
    description,
    videoMode,
    mediaUrl,
    showPlaybackControl,
    stickyAutoplay,
    makeEntireCardClickable,
    deferVideoLoadUntilPlay,
  }: {
    href: string;
    title: string;
    description?: string;
    videoMode?: string;
    mediaUrl?: string;
    showPlaybackControl?: boolean;
    stickyAutoplay?: boolean;
    makeEntireCardClickable?: boolean;
    deferVideoLoadUntilPlay?: boolean;
  }) => (
    <div
      data-testid="poster-card"
      data-video-mode={videoMode}
      data-media-url={mediaUrl}
      data-defer={deferVideoLoadUntilPlay ? "yes" : "no"}
      data-sticky-autoplay={stickyAutoplay ? "yes" : "no"}
    >
      <div data-testid={`poster-card-surface-${title}`}>{title}</div>
      {description && <span>{description}</span>}
      {showPlaybackControl ? (
        <>
          <button type="button" data-carousel-control="true">
            Playback
          </button>
          {makeEntireCardClickable ? (
            <a href={href} aria-label={`Open ${title}`}>
              Open {title}
            </a>
          ) : (
            <a href={href}>Open {title}</a>
          )}
        </>
      ) : (
        <a href={href}>Open {title}</a>
      )}
    </div>
  ),
}));

const mockItems: CarouselItem[] = [
  {
    id: "1",
    type: "listing",
    href: "/listing/1",
    title: "Test Listing",
    description: "A test listing",
    location: "Cape Town",
    mediaUrl: "/test.jpg",
  },
  {
    id: "2",
    type: "business",
    href: "/mzansi-business/2",
    title: "Test Business",
    description: "A test business",
    location: "Johannesburg",
    mediaUrl: "/test2.jpg",
  },
  {
    id: "3",
    type: "promotion",
    href: "/tourism-events/3",
    title: "Test Event",
    description: "A test event",
    location: "Durban",
    mediaUrl: "/test3.jpg",
  },
];

const denseItems: CarouselItem[] = Array.from({ length: 7 }, (_, index) => ({
  id: `dense-${index + 1}`,
  type: "listing" as const,
  href: `/listing/dense-${index + 1}`,
  title: `Dense ${index + 1}`,
  description: `Dense card ${index + 1}`,
  location: "Johannesburg",
  mediaUrl: `/dense-${index + 1}.jpg`,
}));

const expandedItems: CarouselItem[] = Array.from({ length: 15 }, (_, index) => ({
  id: `expanded-${index + 1}`,
  type: (index % 3 === 0 ? "listing" : index % 3 === 1 ? "business" : "promotion") as
    "listing" | "business" | "promotion",
  href: `/expanded/${index + 1}`,
  title: `Expanded ${index + 1}`,
  description: `Expanded card ${index + 1}`,
  location: "South Africa",
  mediaUrl: `/expanded-${index + 1}.jpg`,
}));

const mockBackground: ShowroomDecorativeBackground = {
  src: "/images/showrooms/test-desktop.jpg",
  mobileSrc: "/images/showrooms/test-mobile.jpg",
  objectPosition: "center 38%",
  mobileObjectPosition: "center 22%",
  overlayPreset: "market",
  blurPx: 18,
  dimOpacity: 0.48,
};

// Stub IntersectionObserver
beforeEach(() => {
  class MockIntersectionObserver {
    constructor(cb: IntersectionObserverCallback) {
      cb(
        [{ isIntersecting: true, intersectionRatio: 0.5 } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver
      );
    }
    observe() {}
    disconnect() {}
    unobserve() {}
  }
  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
});

describe("ShowroomCardCarousel", () => {
  it("renders the carousel section with correct aria attributes", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const section =
      screen.getByRole("region", { hidden: true }) ?? screen.getByLabelText("Showroom carousel");
    expect(section || screen.getByLabelText("Showroom carousel")).toBeTruthy();
  });

  it("uses shared viewport-aware spacing", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const section = screen.getByLabelText("Showroom carousel");

    expect(section.className).toContain("showroom-viewport");
  });

  it("uses larger mobile showroom card width while preserving desktop card sizing", () => {
    render(<ShowroomCardCarousel items={mockItems} />);

    const centerSlide = screen.getByRole("group", { name: "1 of 3" });
    expect(centerSlide.className).toContain("showroom-card-frame");
  });

  it("shows three cards on each side on desktop unless told to show fewer", () => {
    const desktopVisibility = (container: HTMLElement, index: number) =>
      container
        .querySelector<HTMLElement>(`[data-showroom-index="${index}"]`)!
        .style.getPropertyValue("--slide-desktop-visibility");
    const homepage = render(<ShowroomCardCarousel items={expandedItems} />);
    expect(desktopVisibility(homepage.container, 3)).toBe("visible");
    homepage.unmount();

    const area = render(<ShowroomCardCarousel items={expandedItems} sideCards={1} />);
    expect(desktopVisibility(area.container, 1)).toBe("visible");
    expect(desktopVisibility(area.container, 3)).toBe("hidden");
  });

  it("reports the post at the front as it changes", async () => {
    const onActiveItemChange = vi.fn();
    render(<ShowroomCardCarousel items={mockItems} onActiveItemChange={onActiveItemChange} />);
    expect(onActiveItemChange).toHaveBeenLastCalledWith(mockItems[0]);
    fireEvent.click(screen.getByRole("button", { name: "Next slide" }));
    await waitFor(() => expect(onActiveItemChange).toHaveBeenLastCalledWith(mockItems[1]));
  });

  it("renders slide groups with positional labels", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    expect(screen.getByRole("group", { name: "1 of 3" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "2 of 3" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "3 of 3" })).toBeInTheDocument();
  });

  it("keeps the playing center card clear while softening side cards", () => {
    render(<ShowroomCardCarousel items={mockItems} />);

    expect(screen.getByRole("group", { name: "1 of 3" })).toHaveAttribute(
      "data-showroom-layer",
      "active"
    );
    expect(screen.getByRole("group", { name: "2 of 3" })).toHaveAttribute(
      "data-showroom-layer",
      "stack"
    );
    expect(screen.getByRole("group", { name: "3 of 3" })).toHaveAttribute(
      "data-showroom-layer",
      "stack"
    );
  });

  it("renders all card items as links", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const cards = screen.getAllByTestId("poster-card");
    // Includes the invisible placeholder + 3 real cards
    expect(cards.length).toBeGreaterThanOrEqual(mockItems.length);
  });

  it("omits descriptions from listing, business, and promotion showroom cards", () => {
    render(<ShowroomCardCarousel items={mockItems} />);

    expect(screen.queryByText("A test listing")).not.toBeInTheDocument();
    expect(screen.queryByText("A test business")).not.toBeInTheDocument();
    expect(screen.queryByText("A test event")).not.toBeInTheDocument();
  });

  it("does not render progress dots below the cards", () => {
    render(<ShowroomCardCarousel items={mockItems} />);

    expect(screen.queryByTestId("showroom-progress")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /go to slide/i })).not.toBeInTheDocument();
  });

  it("renders empty state when no items provided", () => {
    const { container } = render(
      <ShowroomCardCarousel items={[]} emptyTitle="No Items" emptyDescription="Nothing to show" />
    );
    const section = screen.getByLabelText("Showroom carousel");
    const emptyStateCard = Array.from(container.querySelectorAll("div")).find((node) =>
      node.className.includes("showroom-card-frame")
    );
    expect(section).toBeInTheDocument();
    expect(section.className).toContain("showroom-viewport");
    expect(emptyStateCard).toBeDefined();
    // Title renders in the branded message panel and on the artwork card.
    expect(screen.getAllByText("No Items").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Nothing to show").length).toBeGreaterThanOrEqual(1);
  });

  it("renders decorative showroom background layers when configured", () => {
    const { container } = render(
      <ShowroomCardCarousel items={mockItems} background={mockBackground} />
    );

    const desktopBackground = container.querySelector("picture source");
    const mobileBackground = container.querySelector('[data-showroom-background="responsive"]');

    expect(desktopBackground).toHaveAttribute("srcset", "/images/showrooms/test-desktop.jpg");
    expect(mobileBackground).toHaveAttribute("src", "/images/showrooms/test-mobile.jpg");
    expect(container.querySelectorAll("picture img")).toHaveLength(1);
    expect(desktopBackground).toHaveAttribute(
      "media",
      "(min-width: 768px), (orientation: landscape)"
    );
    expect(mobileBackground).toHaveAttribute("fetchpriority", "high");
  });

  it("keeps the default gradient-only shell when no decorative background is provided", () => {
    const { container } = render(<ShowroomCardCarousel items={mockItems} />);

    expect(container.querySelector('[data-showroom-background="desktop"]')).toBeNull();
    expect(container.querySelector('[data-showroom-background="mobile"]')).toBeNull();
  });

  it("preserves the empty state when a decorative background is provided", () => {
    const { container } = render(
      <ShowroomCardCarousel
        items={[]}
        background={mockBackground}
        emptyTitle="No Items"
        emptyDescription="Nothing to show"
      />
    );

    expect(screen.getAllByText("No Items").length).toBeGreaterThanOrEqual(1);
    expect(container.querySelector('[data-showroom-background="responsive"]')).toBeTruthy();
  });

  it("announces active slide changes via aria-live", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument();

    const group = screen.getByLabelText(/carousel slides/i);
    fireEvent.keyDown(group, { key: "ArrowLeft" });

    expect(screen.getByText("Slide 3 of 3")).toBeInTheDocument();
  });

  it("supports keyboard navigation", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const group = screen.getByLabelText(/carousel slides/i);
    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(screen.getByText("Slide 2 of 3")).toBeInTheDocument();
  });

  it("registers pointer event handlers on carousel area", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const group = screen.getByLabelText(/carousel slides/i);
    // Verify the carousel area supports grab/drag interaction
    expect(group.className).toContain("cursor-grab");
    expect(group.className).toContain("touch-pan-y");
    expect(group.className).toContain("select-none");
  });

  it("swipes left to the next card in sequence", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const group = screen.getByLabelText(/carousel slides/i);

    fireEvent.pointerDown(group, { clientX: 240, pointerId: 1 });
    fireEvent.pointerMove(group, { clientX: 120, pointerId: 1 });
    expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument();
    fireEvent.pointerUp(group, { clientX: 120, pointerId: 1 });

    expect(screen.getByText("Slide 2 of 3")).toBeInTheDocument();
  });

  it("keeps slot transforms anchored instead of using shared drag translation classes", () => {
    render(<ShowroomCardCarousel items={mockItems} />);

    const slide = screen.getByRole("group", { name: "1 of 3" });
    expect(slide.className).not.toContain("drag-x");
  });

  it("swipes right to the previous card in sequence", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const group = screen.getByLabelText(/carousel slides/i);

    fireEvent.pointerDown(group, { clientX: 120, pointerId: 1 });
    fireEvent.pointerMove(group, { clientX: 250, pointerId: 1 });
    expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument();
    fireEvent.pointerUp(group, { clientX: 250, pointerId: 1 });

    expect(screen.getByText("Slide 3 of 3")).toBeInTheDocument();
  });

  it("snaps back to the same card after a short drag", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const group = screen.getByLabelText(/carousel slides/i);

    fireEvent.pointerDown(group, { clientX: 240, pointerId: 1 });
    fireEvent.pointerMove(group, { clientX: 216, pointerId: 1 });
    fireEvent.pointerUp(group, { clientX: 216, pointerId: 1 });

    expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument();
  });

  it("supports drag gestures that begin on the nested active card link surface", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const activeLink = screen.getByRole("link", { name: "Open Test Listing" });

    fireEvent.pointerDown(activeLink, { clientX: 240, pointerId: 1 });
    fireEvent.pointerMove(activeLink, { clientX: 120, pointerId: 1 });
    fireEvent.pointerUp(activeLink, { clientX: 120, pointerId: 1 });

    expect(screen.getByText("Slide 2 of 3")).toBeInTheDocument();
  });

  it("does not cancel pointerdown defaults on the active card link surface", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const activeLink = screen.getByRole("link", { name: "Open Test Listing" });

    expect(fireEvent.pointerDown(activeLink, { clientX: 240, pointerId: 1 })).toBe(true);
  });

  it("treats side-card drags as carousel rotation instead of a recenter click", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const sideLink = screen.getByRole("link", { name: "Open Test Business" });

    fireEvent.pointerDown(sideLink, { clientX: 120, pointerId: 1 });
    fireEvent.pointerMove(sideLink, { clientX: 250, pointerId: 1 });
    fireEvent.pointerUp(sideLink, { clientX: 250, pointerId: 1 });

    expect(screen.getByText("Slide 3 of 3")).toBeInTheDocument();
  });

  it("passes ambient videoMode to center card", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const cards = screen.getAllByTestId("poster-card");
    // The invisible placeholder has no videoMode, real cards do
    const ambientCards = cards.filter((c) => c.getAttribute("data-video-mode") === "ambient");
    expect(ambientCards.length).toBe(1);
  });

  it("defers hero video downloads until the visitor presses play", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const cards = screen.getAllByTestId("poster-card");
    const ambientCard = cards.find((card) => card.getAttribute("data-video-mode") === "ambient");

    expect(ambientCard).toHaveAttribute("data-defer", "yes");
  });

  it("keeps playable video source on center card only", () => {
    const videoItems: CarouselItem[] = [
      {
        id: "v1",
        type: "listing",
        href: "/listing/v1",
        title: "Center Video",
        mediaUrl: "https://cdn.example.com/center.mp4",
        posterUrl: "https://cdn.example.com/center.jpg",
      },
      {
        id: "v2",
        type: "listing",
        href: "/listing/v2",
        title: "Side Video No Poster",
        mediaUrl: "https://cdn.example.com/side.mp4",
      },
      {
        id: "v3",
        type: "listing",
        href: "/listing/v3",
        title: "Side Video With Poster",
        mediaUrl: "https://cdn.example.com/side2.mp4",
        posterUrl: "https://cdn.example.com/side2.jpg",
      },
    ];

    render(<ShowroomCardCarousel items={videoItems} />);
    const cards = screen.getAllByTestId("poster-card");
    const realCards = cards.slice(1); // skip invisible placeholder card

    const center = realCards.find((c) => c.getAttribute("data-video-mode") === "ambient");
    expect(center?.getAttribute("data-media-url")).toBe("https://cdn.example.com/center.mp4");

    const sideCards = realCards.filter((c) => c.getAttribute("data-video-mode") !== "ambient");
    expect(sideCards).toHaveLength(2);
    // No media URL: the card shows its logo placeholder.
    expect(sideCards[0].getAttribute("data-media-url")).toBeNull();
    expect(sideCards[1].getAttribute("data-media-url")).toBe("https://cdn.example.com/side2.jpg");
  });

  it("shows the logo placeholder for active video cards without a poster", () => {
    const videoItems: CarouselItem[] = [
      {
        id: "v1",
        type: "listing",
        href: "/listing/v1",
        title: "Center Video Without Poster",
        mediaUrl: "https://cdn.example.com/center.mp4",
      },
      mockItems[1],
    ];

    render(<ShowroomCardCarousel items={videoItems} />);
    const cards = screen.getAllByTestId("poster-card");
    const center = cards.slice(1).find((c) => c.getAttribute("data-video-mode") === "ambient");

    expect(center).not.toHaveAttribute("data-media-url");
  });

  it("shows the logo placeholder for side video cards without posters", () => {
    const videoItems: CarouselItem[] = [
      {
        id: "v1",
        type: "listing",
        href: "/listing/v1",
        title: "Center Video",
        mediaUrl: "https://cdn.example.com/center.mp4",
      },
      {
        id: "v2",
        type: "business",
        href: "/mzansi-business/v2",
        title: "Side Business Video",
        mediaUrl: "https://cdn.example.com/side.mp4",
      },
    ];

    render(<ShowroomCardCarousel items={videoItems} />);
    const cards = screen.getAllByTestId("poster-card");
    const sideCards = cards
      .slice(1)
      .filter((card) => card.getAttribute("data-video-mode") !== "ambient");

    expect(sideCards[0]).not.toHaveAttribute("data-media-url");
  });

  it("keeps arrow controls desktop-only while mobile relies on swipe and keyboard", () => {
    render(<ShowroomCardCarousel items={mockItems} />);

    const prevButton = screen.getByRole("button", { name: "Previous slide" });
    const nextButton = screen.getByRole("button", { name: "Next slide" });

    // Hidden below the lg breakpoint so mobile stays swipe-first.
    expect(prevButton.className).toContain("hidden");
    expect(prevButton.className).toContain("lg:flex");
    expect(nextButton.className).toContain("hidden");
    expect(nextButton.className).toContain("lg:flex");

    // Arrows drive the same sequence as swipe/keyboard.
    fireEvent.click(nextButton);
    expect(screen.getByText("Slide 2 of 3")).toBeInTheDocument();
    fireEvent.click(prevButton);
    expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument();
  });

  it("renders an active card link to the detail page", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const activeLink = screen.getByRole("link", { name: "Open Test Listing" });
    expect(activeLink).toHaveAttribute("href", "/listing/1");
  });

  it("recenters a side card before navigation instead of opening it immediately", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    fireEvent.click(screen.getByText("Open Test Business"));
    expect(screen.getByText("Slide 2 of 3")).toBeInTheDocument();
  });

  it("keeps mobile side cards inside the viewport by using tighter side offsets", () => {
    render(<ShowroomCardCarousel items={mockItems} />);

    expect(
      screen
        .getByRole("group", { name: "2 of 3" })
        .style.getPropertyValue("--slide-mobile-transform")
    ).toContain("-50% + 23%");
    expect(
      screen
        .getByRole("group", { name: "3 of 3" })
        .style.getPropertyValue("--slide-mobile-transform")
    ).toContain("-50% + -23%");
  });

  it("does not navigate when playback controls are tapped", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    fireEvent.click(screen.getByRole("button", { name: "Playback" }));
    expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument();
  });

  it("renders exactly one playable center card at a time", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    expect(screen.getAllByRole("button", { name: "Playback" })).toHaveLength(1);
  });

  it("links sticky autoplay to the focused showroom card only", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    const stickyCards = screen
      .getAllByTestId("poster-card")
      .filter((el) => el.getAttribute("data-sticky-autoplay") === "yes");
    expect(stickyCards).toHaveLength(1);
    expect(stickyCards[0]).toHaveTextContent("Test Listing");
  });

  it("moves the sticky autoplay link as the user focuses another card", () => {
    render(<ShowroomCardCarousel items={mockItems} />);
    fireEvent.click(screen.getByText("Open Test Business"));
    const stickyCards = screen
      .getAllByTestId("poster-card")
      .filter((el) => el.getAttribute("data-sticky-autoplay") === "yes");
    expect(stickyCards).toHaveLength(1);
    expect(stickyCards[0]).toHaveTextContent("Test Business");
  });

  it("renders the wider desktop stack when seven cards are available", () => {
    render(<ShowroomCardCarousel items={denseItems} />);

    expect(screen.getByRole("group", { name: "1 of 7" })).toHaveAttribute("data-slot-offset", "0");
    expect(screen.getByRole("group", { name: "4 of 7" })).toHaveAttribute("data-slot-offset", "3");
    expect(screen.getByRole("group", { name: "5 of 7" })).toHaveAttribute("data-slot-offset", "-3");
  });

  it("renders the simplified desktop stack without extra support cards", () => {
    const { container } = render(<ShowroomCardCarousel items={expandedItems} />);

    const supportCards = container.querySelectorAll('[data-showroom-layer="support"]');
    const activeCards = container.querySelectorAll('[data-showroom-layer="active"]');
    const stackCards = container.querySelectorAll('[data-showroom-layer="stack"]');

    expect(supportCards).toHaveLength(0);
    expect(activeCards).toHaveLength(1);
    expect(stackCards).toHaveLength(6);
  });
});

it("does not advance the carousel during a diagonal vertical touch scroll", () => {
  render(<ShowroomCardCarousel items={mockItems} />);
  const group = screen.getByLabelText("Carousel slides", { exact: true });
  fireEvent.pointerDown(group, {
    clientX: 240,
    clientY: 500,
    pointerId: 9,
    pointerType: "touch",
    button: 0,
  });
  fireEvent.pointerMove(window, { clientX: 170, clientY: 200, pointerId: 9, pointerType: "touch" });
  fireEvent.pointerUp(window, { clientX: 170, clientY: 200, pointerId: 9, pointerType: "touch" });
  expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument();
});

describe("auto-advance (autoplay)", () => {
  let visibilityCallback: IntersectionObserverCallback | undefined;

  class MockIntersectionObserver {
    constructor(callback: IntersectionObserverCallback) {
      visibilityCallback = callback;
    }
    observe = vi.fn();
    disconnect = vi.fn();
    unobserve = vi.fn();
    takeRecords = vi.fn(() => []);
    root = null;
    rootMargin = "";
    thresholds = [];
  }

  function triggerVisible() {
    act(() => {
      visibilityCallback?.(
        [{ isIntersecting: true, intersectionRatio: 0.5 } as IntersectionObserverEntry],
        {} as IntersectionObserver
      );
    });
  }

  beforeEach(() => {
    visibilityCallback = undefined;
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("auto-advances slides by default while visible", () => {
    render(<ShowroomCardCarousel items={mockItems} imageDisplayMs={100} />);
    triggerVisible();
    expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.getByText("Slide 2 of 3")).toBeInTheDocument();
  });

  it("does not auto-advance when the page disables autoplay (mobile policy)", () => {
    render(
      <AutoplayPolicyProvider disableAutoplay>
        <ShowroomCardCarousel items={mockItems} imageDisplayMs={100} />
      </AutoplayPolicyProvider>
    );
    triggerVisible();

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument();
  });
});

describe("ShowroomCardCarousel desktop aside", () => {
  it("renders the aside in the showroom and moves the cards right on desktop", () => {
    render(
      <ShowroomCardCarousel items={mockItems} desktopAside={<p>Welcome beside the cards</p>} />
    );

    const section = screen.getByLabelText("Showroom carousel");
    expect(section).toContainElement(screen.getByText("Welcome beside the cards"));
    const coverflow = screen.getByLabelText("Carousel slides");
    expect(coverflow.className).toContain("lg:ml-[42%]");
    expect(coverflow.className).toContain("lg:w-[58%]");
    expect(screen.getByRole("button", { name: "Previous slide" }).className).toContain(
      "left-[calc(42%+1rem)]"
    );
  });

  it("keeps every card at the shared card size", () => {
    render(<ShowroomCardCarousel items={expandedItems} desktopAside={<span />} />);

    for (const slide of screen.getAllByRole("group", { hidden: true })) {
      expect(slide.className).toContain("showroom-card-frame");
    }
  });

  it("shows two side cards each way on desktop instead of three", () => {
    // Desktop visibility of the slide at a given position, as the CSS reads it.
    const desktopVisibility = (container: HTMLElement, index: number) =>
      container
        .querySelector<HTMLElement>(`[data-showroom-index="${index}"]`)
        ?.style.getPropertyValue("--slide-desktop-visibility");

    const plain = render(<ShowroomCardCarousel items={expandedItems} />);
    expect(desktopVisibility(plain.container, 3)).toBe("visible");
    plain.unmount();

    const split = render(<ShowroomCardCarousel items={expandedItems} desktopAside={<span />} />);
    expect(desktopVisibility(split.container, 2)).toBe("visible");
    expect(desktopVisibility(split.container, 3)).toBe("hidden");
    expect(desktopVisibility(split.container, 12)).toBe("hidden");
    expect(desktopVisibility(split.container, 13)).toBe("visible");
  });

  it("preserves the desktop aside and split layout in the empty state", () => {
    const { container } = render(
      <ShowroomCardCarousel
        items={[]}
        emptyTitle="No Items"
        emptyDescription="Nothing to show"
        desktopAside={<p>Welcome beside empty showroom</p>}
      />
    );

    const section = screen.getByLabelText("Showroom carousel");
    expect(section).toContainElement(screen.getByText("Welcome beside empty showroom"));
    expect(container.querySelector(".lg\\:ml-\\[42\\%\\]")).not.toBeNull();
  });

  it("leaves the layout unchanged without an aside", () => {
    render(<ShowroomCardCarousel items={mockItems} />);

    expect(screen.getByLabelText("Carousel slides").className).not.toContain("lg:ml-[42%]");
    expect(screen.getByRole("button", { name: "Previous slide" }).className).toContain("left-4");
  });

  it("defers media on hidden offscreen slides until rotation brings them near the visible stack", () => {
    const { container } = render(
      <ShowroomCardCarousel items={expandedItems} desktopAside={<span />} />
    );
    const mediaAt = (index: number) =>
      container
        .querySelector(`[data-showroom-index="${index}"] [data-testid="poster-card"]`)
        ?.getAttribute("data-media-url");

    // In split mode (maxVisibleDepth = 2), offsets -2..+2 load immediately; hidden
    // offscreen slides (e.g. index 3..12) skip media until the user interacts.
    expect(mediaAt(0)).toBe("/expanded-1.jpg");
    expect(mediaAt(2)).toBe("/expanded-3.jpg");
    expect(mediaAt(3)).toBeNull();
    expect(mediaAt(7)).toBeNull();

    // Advancing to slide 1 expands the preload window one slide ahead (offset 3 loads too).
    fireEvent.click(screen.getByRole("button", { name: "Next slide" }));
    expect(mediaAt(3)).toBe("/expanded-4.jpg");
    expect(mediaAt(4)).toBe("/expanded-5.jpg");
  });
});
