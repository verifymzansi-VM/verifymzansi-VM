import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutoScrollRail, useAutoScrollRailItemState } from "./auto-scroll-rail";

const HOVER_QUERY = "(hover: hover) and (pointer: fine)";

const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
  matches: query === HOVER_QUERY, // desktop by default: hover=true, reduced-motion=false
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
}));

function mockRailLayout(rail: HTMLDivElement, scrollLeft: number) {
  let capturedPointerId: number | null = null;
  Object.defineProperty(rail, "scrollTo", {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(rail, "clientWidth", { configurable: true, value: 300 });
  Object.defineProperty(rail, "scrollWidth", { configurable: true, value: 900 });
  Object.defineProperty(rail, "scrollLeft", {
    configurable: true,
    writable: true,
    value: scrollLeft,
  });
  Object.defineProperty(rail.firstElementChild, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ width: 240 }),
  });
  Object.defineProperty(rail, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ left: 24 }),
  });
  Object.defineProperty(rail, "setPointerCapture", {
    configurable: true,
    value: vi.fn((pointerId: number) => {
      capturedPointerId = pointerId;
    }),
  });
  Object.defineProperty(rail, "releasePointerCapture", {
    configurable: true,
    value: vi.fn((pointerId: number) => {
      if (capturedPointerId === pointerId) {
        capturedPointerId = null;
      }
    }),
  });
  Object.defineProperty(rail, "hasPointerCapture", {
    configurable: true,
    value: vi.fn((pointerId: number) => capturedPointerId === pointerId),
  });
}

function RailItemProbe({ label }: { label: string }) {
  const { isActive, isRailDragging } = useAutoScrollRailItemState();
  return (
    <div
      data-testid={`rail-item-${label}`}
      data-active={isActive ? "true" : "false"}
      data-dragging={isRailDragging ? "true" : "false"}
    >
      {label}
    </div>
  );
}

function RailLinkProbe({
  label,
  onClick,
}: {
  label: string;
  onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <a href={`/${label}`} data-testid={`rail-link-${label}`} onClick={onClick}>
      {label}
    </a>
  );
}

function RailControlProbe({ onClick }: { onClick?: () => void }) {
  return (
    <button type="button" data-carousel-control="true" onClick={onClick}>
      Control
    </button>
  );
}

describe("AutoScrollRail", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", matchMediaMock);
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: matchMediaMock,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (window as Partial<Window>).matchMedia;
  });

  it("auto-advances horizontally when visible", () => {
    render(
      <AutoScrollRail ariaLabel="Test rail" intervalMs={1000}>
        <div>First</div>
        <div>Second</div>
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Test rail") as HTMLDivElement;
    mockRailLayout(rail, 0);
    const scrollToSpy = vi.spyOn(rail, "scrollTo").mockImplementation(() => undefined);

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(scrollToSpy).toHaveBeenCalledWith({ left: 240, behavior: "smooth" });
  });

  it("keeps focused cards still until keyboard focus leaves the rail", () => {
    render(
      <AutoScrollRail ariaLabel="Focus rail" intervalMs={1000}>
        <a href="/first">First</a>
        <a href="/second">Second</a>
      </AutoScrollRail>
    );
    const rail = screen.getByLabelText("Focus rail") as HTMLDivElement;
    mockRailLayout(rail, 0);
    fireEvent.focus(screen.getByText("First"));
    act(() => vi.advanceTimersByTime(10000));
    expect(rail.scrollTo).not.toHaveBeenCalled();
    fireEvent.blur(screen.getByText("First"), { relatedTarget: screen.getByText("Second") });
    fireEvent.focus(screen.getByText("Second"));
    act(() => vi.advanceTimersByTime(1000));
    expect(rail.scrollTo).not.toHaveBeenCalled();
    fireEvent.blur(screen.getByText("Second"), { relatedTarget: null });
    act(() => vi.advanceTimersByTime(1000));
    expect(rail.scrollTo).toHaveBeenCalled();
  });

  it("pauses while hovered and resumes when the pointer leaves", () => {
    render(
      <AutoScrollRail ariaLabel="Hover rail" intervalMs={1000}>
        <div>First</div>
        <div>Second</div>
      </AutoScrollRail>
    );
    const rail = screen.getByLabelText("Hover rail") as HTMLDivElement;
    mockRailLayout(rail, 0);
    fireEvent.mouseEnter(rail);
    act(() => vi.advanceTimersByTime(10000));
    expect(rail.scrollTo).not.toHaveBeenCalled();
    fireEvent.mouseLeave(rail);
    act(() => vi.advanceTimersByTime(1000));
    expect(rail.scrollTo).toHaveBeenCalled();
  });

  it("stops autoplay in a hidden tab", () => {
    render(
      <AutoScrollRail ariaLabel="Visibility rail" intervalMs={1000}>
        <div>First</div>
        <div>Second</div>
      </AutoScrollRail>
    );
    const rail = screen.getByLabelText("Visibility rail") as HTMLDivElement;
    mockRailLayout(rail, 0);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    act(() => vi.advanceTimersByTime(10000));
    expect(rail.scrollTo).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
    act(() => vi.advanceTimersByTime(1000));
    expect(rail.scrollTo).toHaveBeenCalled();
    hidden.mockRestore();
  });

  it("wraps back to the start when the rail reaches the end", () => {
    render(
      <AutoScrollRail ariaLabel="Wrap rail" intervalMs={1000}>
        <div>First</div>
        <div>Second</div>
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Wrap rail") as HTMLDivElement;
    mockRailLayout(rail, 600);
    const scrollToSpy = vi.spyOn(rail, "scrollTo").mockImplementation(() => undefined);

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(scrollToSpy).toHaveBeenCalledWith({ left: 0, behavior: "smooth" });
  });

  it("pauses after user interaction and resumes later", () => {
    render(
      <AutoScrollRail ariaLabel="Pause rail" intervalMs={1000} pauseAfterInteractionMs={2000}>
        <div>First</div>
        <div>Second</div>
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Pause rail") as HTMLDivElement;
    mockRailLayout(rail, 0);
    const scrollToSpy = vi.spyOn(rail, "scrollTo").mockImplementation(() => undefined);

    act(() => {
      fireEvent.pointerDown(rail);
      vi.advanceTimersByTime(1000);
    });
    expect(scrollToSpy).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(scrollToSpy).toHaveBeenCalledWith({ left: 240, behavior: "smooth" });
  });

  it("skips auto-advance when reduced motion is enabled", () => {
    matchMediaMock.mockImplementation((_query: string) => ({
      matches: true, // both hover and reduced-motion return true
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    render(
      <AutoScrollRail ariaLabel="Reduced motion rail" intervalMs={1000}>
        <div>First</div>
        <div>Second</div>
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Reduced motion rail") as HTMLDivElement;
    mockRailLayout(rail, 0);
    const scrollToSpy = vi.spyOn(rail, "scrollTo").mockImplementation(() => undefined);

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it("skips auto-advance on touch-only devices", () => {
    matchMediaMock.mockImplementation((query: string) => ({
      matches: query === HOVER_QUERY ? false : false, // touch device: no hover, no reduced-motion
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    render(
      <AutoScrollRail ariaLabel="Touch rail" intervalMs={1000}>
        <div>First</div>
        <div>Second</div>
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Touch rail") as HTMLDivElement;
    mockRailLayout(rail, 0);
    const scrollToSpy = vi.spyOn(rail, "scrollTo").mockImplementation(() => undefined);

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it("hides edge fades when disabled", () => {
    render(
      <AutoScrollRail ariaLabel="Fade-free rail" showEdgeFades={false}>
        <div>First</div>
        <div>Second</div>
      </AutoScrollRail>
    );

    expect(screen.queryByTestId("auto-scroll-rail-fade-left")).not.toBeInTheDocument();
    expect(screen.queryByTestId("auto-scroll-rail-fade-right")).not.toBeInTheDocument();
  });

  it("removes edge padding when flushEdges is enabled", () => {
    render(
      <AutoScrollRail ariaLabel="Flush rail" flushEdges>
        <div>First</div>
        <div>Second</div>
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Flush rail");
    expect(rail.className).toContain("mx-0");
    expect(rail.className).toContain("px-0");
    expect(rail.className).not.toContain("-mx-2");
  });

  it("tracks the centered item as the active rail item", () => {
    render(
      <AutoScrollRail ariaLabel="Active rail">
        <RailItemProbe label="one" />
        <RailItemProbe label="two" />
        <RailItemProbe label="three" />
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Active rail") as HTMLDivElement;
    mockRailLayout(rail, 0);

    act(() => {
      vi.runAllTimers();
    });
    expect(screen.getByTestId("rail-item-one")).toHaveAttribute("data-active", "true");

    act(() => {
      rail.scrollLeft = 480;
      fireEvent.scroll(rail);
      vi.runAllTimers();
    });

    expect(screen.getByTestId("rail-item-three")).toHaveAttribute("data-active", "true");
  });

  it("focuses the last card at the end of the rail, not the half-hidden one before it", () => {
    render(
      <AutoScrollRail ariaLabel="End rail">
        {["one", "two", "three", "four", "five"].map((label) => (
          <RailItemProbe key={label} label={label} />
        ))}
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("End rail") as HTMLDivElement;
    mockRailLayout(rail, 0);

    act(() => {
      // Furthest the rail can scroll (900 - 300); 600 / 240 alone would pick card four.
      rail.scrollLeft = 600;
      fireEvent.scroll(rail);
      vi.runAllTimers();
    });

    expect(screen.getByTestId("rail-item-five")).toHaveAttribute("data-active", "true");
    expect(screen.getByTestId("rail-item-four")).toHaveAttribute("data-active", "false");
  });

  it("focuses a card and scrolls to it when its play button is pressed", () => {
    render(
      <AutoScrollRail ariaLabel="Play rail">
        <RailItemProbe label="one" />
        <div>
          <RailItemProbe label="two" />
          <button type="button" aria-label="Play video: two">
            Play
          </button>
        </div>
        <RailItemProbe label="three" />
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Play rail") as HTMLDivElement;
    mockRailLayout(rail, 0);
    act(() => {
      vi.runAllTimers();
    });
    expect(screen.getByTestId("rail-item-one")).toHaveAttribute("data-active", "true");

    fireEvent.click(screen.getByRole("button", { name: "Play video: two" }));

    expect(screen.getByTestId("rail-item-two")).toHaveAttribute("data-active", "true");
    expect(rail.scrollTo).toHaveBeenCalledWith({ left: 240, behavior: "smooth" });
  });

  it("keeps a pressed card focused while the rail slides to it, until the visitor moves the rail", () => {
    render(
      <AutoScrollRail ariaLabel="Press rail">
        <RailItemProbe label="one" />
        <div>
          <RailItemProbe label="two" />
          <button type="button" aria-label="Play video: two">
            Play
          </button>
        </div>
        <RailItemProbe label="three" />
      </AutoScrollRail>
    );
    const rail = screen.getByLabelText("Press rail") as HTMLDivElement;
    mockRailLayout(rail, 0);
    const scrollTo = (left: number) =>
      act(() => {
        rail.scrollLeft = left;
        fireEvent.scroll(rail);
        vi.advanceTimersByTime(50);
      });

    fireEvent.click(screen.getByRole("button", { name: "Play video: two" }));
    // Barely moved: by position alone the first card is still the focused one.
    scrollTo(30);
    expect(screen.getByTestId("rail-item-two")).toHaveAttribute("data-active", "true");
    scrollTo(240);
    expect(screen.getByTestId("rail-item-two")).toHaveAttribute("data-active", "true");

    scrollTo(0);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByTestId("rail-item-one")).toHaveAttribute("data-active", "true");
  });

  it("marks the rail as dragging while desktop pointer dragging is active", () => {
    render(
      <AutoScrollRail ariaLabel="Dragging rail">
        <RailItemProbe label="one" />
        <RailItemProbe label="two" />
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Dragging rail") as HTMLDivElement;
    mockRailLayout(rail, 0);

    fireEvent.pointerDown(rail, { pointerType: "mouse", button: 0, clientX: 120, pointerId: 1 });
    fireEvent.pointerMove(rail, { pointerType: "mouse", clientX: 180, pointerId: 1 });

    expect(screen.getByTestId("rail-item-one")).toHaveAttribute("data-dragging", "true");

    fireEvent.pointerUp(rail, { pointerType: "mouse", pointerId: 1 });

    expect(screen.getByTestId("rail-item-one")).toHaveAttribute("data-dragging", "false");
  });

  it("supports desktop dragging that begins on a nested card link surface", () => {
    render(
      <AutoScrollRail ariaLabel="Nested link rail">
        <RailLinkProbe label="one" />
        <RailLinkProbe label="two" />
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Nested link rail") as HTMLDivElement;
    mockRailLayout(rail, 240);
    const link = screen.getByTestId("rail-link-one");

    fireEvent.pointerDown(link, { pointerType: "mouse", button: 0, clientX: 180, pointerId: 7 });
    fireEvent.pointerMove(rail, { pointerType: "mouse", clientX: 120, pointerId: 7 });

    expect(rail.scrollLeft).toBe(360);

    fireEvent.pointerUp(rail, { pointerType: "mouse", pointerId: 7 });
  });

  it("does not cancel pointerdown defaults or capture the pointer when a click starts on a card link", () => {
    render(
      <AutoScrollRail ariaLabel="Clickable link rail">
        <RailLinkProbe label="one" />
        <RailLinkProbe label="two" />
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Clickable link rail") as HTMLDivElement;
    mockRailLayout(rail, 240);
    const link = screen.getByTestId("rail-link-one");

    expect(
      fireEvent.pointerDown(link, {
        pointerType: "mouse",
        button: 0,
        clientX: 180,
        pointerId: 8,
      })
    ).toBe(true);
    expect(rail.setPointerCapture).not.toHaveBeenCalled();
  });

  it("suppresses click-through after a desktop drag gesture", () => {
    const clickSpy = vi.fn();

    render(
      <AutoScrollRail ariaLabel="Click suppression rail">
        <RailLinkProbe label="one" onClick={clickSpy} />
        <RailLinkProbe label="two" />
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Click suppression rail") as HTMLDivElement;
    mockRailLayout(rail, 240);
    const link = screen.getByTestId("rail-link-one");

    fireEvent.pointerDown(link, { pointerType: "mouse", button: 0, clientX: 180, pointerId: 9 });
    fireEvent.pointerMove(rail, { pointerType: "mouse", clientX: 120, pointerId: 9 });
    fireEvent.pointerUp(rail, { pointerType: "mouse", pointerId: 9 });
    fireEvent.click(link);

    expect(clickSpy).not.toHaveBeenCalled();

    act(() => {
      vi.runAllTimers();
    });
  });

  it("clears desktop drag state when pointer capture is cancelled", () => {
    render(
      <AutoScrollRail ariaLabel="Cancelled drag rail">
        <RailItemProbe label="one" />
        <RailItemProbe label="two" />
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Cancelled drag rail") as HTMLDivElement;
    mockRailLayout(rail, 0);

    fireEvent.pointerDown(rail, { pointerType: "mouse", button: 0, clientX: 120, pointerId: 3 });
    fireEvent.pointerMove(rail, { pointerType: "mouse", clientX: 180, pointerId: 3 });

    expect(screen.getByTestId("rail-item-one")).toHaveAttribute("data-dragging", "true");

    fireEvent.pointerCancel(rail, { pointerType: "mouse", pointerId: 3 });

    expect(screen.getByTestId("rail-item-one")).toHaveAttribute("data-dragging", "false");
  });

  it("does not start dragging when the pointer down begins on a real control", () => {
    const controlClickSpy = vi.fn();

    render(
      <AutoScrollRail ariaLabel="Control-protected rail">
        <RailControlProbe onClick={controlClickSpy} />
        <RailItemProbe label="two" />
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Control-protected rail") as HTMLDivElement;
    mockRailLayout(rail, 120);
    const control = screen.getByRole("button", { name: "Control" });

    fireEvent.pointerDown(control, {
      pointerType: "mouse",
      button: 0,
      clientX: 180,
      pointerId: 12,
    });
    fireEvent.pointerMove(rail, { pointerType: "mouse", clientX: 60, pointerId: 12 });
    fireEvent.pointerUp(rail, { pointerType: "mouse", pointerId: 12 });
    fireEvent.click(control);

    expect(rail.scrollLeft).toBe(120);
    expect(controlClickSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("rail-item-two")).toHaveAttribute("data-dragging", "false");
  });

  it("keeps a touch tap from counting as a drag, so a playing card stays playing", () => {
    render(
      <AutoScrollRail ariaLabel="Touch tap rail">
        <RailItemProbe label="one" />
        <RailItemProbe label="two" />
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Touch tap rail") as HTMLDivElement;
    mockRailLayout(rail, 0);

    fireEvent.touchStart(rail);
    expect(screen.getByTestId("rail-item-one")).toHaveAttribute("data-dragging", "false");

    act(() => {
      fireEvent.touchEnd(rail);
      vi.advanceTimersByTime(150);
    });

    expect(screen.getByTestId("rail-item-one")).toHaveAttribute("data-dragging", "false");
  });

  it("marks the rail as dragging once a touch scrolls it and clears after settle", () => {
    render(
      <AutoScrollRail ariaLabel="Touch dragging rail">
        <RailItemProbe label="one" />
        <RailItemProbe label="two" />
      </AutoScrollRail>
    );

    const rail = screen.getByLabelText("Touch dragging rail") as HTMLDivElement;
    mockRailLayout(rail, 0);

    fireEvent.touchStart(rail);
    fireEvent.scroll(rail);
    expect(screen.getByTestId("rail-item-one")).toHaveAttribute("data-dragging", "true");

    act(() => {
      fireEvent.touchEnd(rail);
      vi.advanceTimersByTime(150);
    });

    expect(screen.getByTestId("rail-item-one")).toHaveAttribute("data-dragging", "false");
  });
});
