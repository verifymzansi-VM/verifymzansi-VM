import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ImmersiveDetailGate } from "./immersive-detail-gate";
import { useClassicSuppressed } from "./classic-suppression";
import { useTrackContentView } from "@/hooks/use-track-content-view";
import type { FeedSlide } from "@/lib/feed/types";

const mocks = vi.hoisted(() => ({ fail: false, track: vi.fn(() => () => {}) }));
vi.mock("next/dynamic", () => ({
  default: () =>
    function TestViewer() {
      if (mocks.fail) throw new Error("Viewer chunk unavailable");
      return <div>Desktop viewer{useClassicSuppressed()() ? " (suppressed)" : ""}</div>;
    },
}));
vi.mock("@/lib/views/content-views", () => ({ trackContentViewAfterDwell: mocks.track }));
const slide = { id: "one", href: "/listing/one", targetType: "listing" } as FeedSlide;

describe("desktop viewer gate", () => {
  beforeEach(() => {
    mocks.fail = false;
    mocks.track.mockClear();
  });

  function matchDesktop(matches: boolean) {
    let change: (() => void) | undefined;
    vi.spyOn(window, "matchMedia").mockImplementation((media) => ({
      get matches() {
        return matches;
      },
      media,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn((_type, listener) => {
        change = listener;
      }),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    return (desktop: boolean) =>
      act(() => {
        matches = desktop;
        change?.();
      });
  }

  function ClassicProfile() {
    useTrackContentView("one", "listing");
    return <p>Classic profile</p>;
  }

  it("releases classic playback and counting on resize and restores the viewer on desktop", () => {
    const resize = matchDesktop(true);
    window.history.replaceState(null, "", slide.href);
    render(
      <ImmersiveDetailGate initialSlide={slide}>
        <ClassicProfile />
      </ImmersiveDetailGate>
    );
    expect(mocks.track).not.toHaveBeenCalled();
    resize(false);
    expect(screen.getByText("Classic profile")).toBeVisible();
    expect(mocks.track).toHaveBeenCalledTimes(1);
    resize(true);
    expect(screen.getByText("Desktop viewer")).toBeVisible();
    expect(screen.getByText("Classic profile")).not.toBeVisible();
  });

  it("keeps the classic profile on mobile", () => {
    matchDesktop(false);
    render(
      <ImmersiveDetailGate initialSlide={slide}>
        <p>Classic profile</p>
      </ImmersiveDetailGate>
    );
    expect(screen.getByText("Classic profile")).toBeVisible();
    expect(screen.queryByText("Desktop viewer")).not.toBeInTheDocument();
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("hides classic playback and mounts the desktop viewer outside the page shell", () => {
    matchDesktop(true);
    const { container } = render(
      <div data-desktop-scale>
        <ImmersiveDetailGate initialSlide={slide}>
          <p>Classic profile</p>
        </ImmersiveDetailGate>
      </div>
    );
    expect(screen.getByText("Classic profile")).not.toBeVisible();
    expect(container.querySelector("[data-immersive-spacer]")).toBeInTheDocument();
    expect(screen.getByText("Desktop viewer")).toBeVisible();
    expect(container.contains(screen.getByText("Desktop viewer"))).toBe(false);
    expect(container.querySelector("[data-desktop-scale]")).toHaveAttribute("inert");
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("lets the desktop viewer's own videos load while the classic page stays suppressed", () => {
    matchDesktop(true);
    function ClassicProbe() {
      return <p>Classic {useClassicSuppressed()() ? "suppressed" : "live"}</p>;
    }
    render(
      <ImmersiveDetailGate initialSlide={slide}>
        <ClassicProbe />
      </ImmersiveDetailGate>
    );
    expect(screen.getByText("Classic suppressed")).toBeInTheDocument();
    // The viewer is portaled, and context passes through portals: it must not inherit.
    expect(screen.getByText("Desktop viewer")).toBeInTheDocument();
  });

  it("restores the classic profile if the desktop viewer fails", () => {
    matchDesktop(true);
    mocks.fail = true;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(
        <ImmersiveDetailGate initialSlide={slide}>
          <ClassicProfile />
        </ImmersiveDetailGate>
      );
      expect(screen.getByText("Classic profile")).toBeVisible();
      expect(mocks.track).toHaveBeenCalledTimes(1);
      expect(mocks.track).toHaveBeenCalledWith(
        {
          type: "listing",
          id: "one",
          source: "page",
          surface: "detail",
        },
        expect.any(Function)
      );
    } finally {
      consoleError.mockRestore();
    }
  });
});
