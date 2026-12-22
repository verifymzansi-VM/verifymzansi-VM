import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ImmersiveActionRail } from "./immersive-action-rail";
import { ImmersiveTopBar } from "./immersive-top-bar";
import { ImmersiveViewer } from "./immersive-viewer";
import type { FeedItem, FeedSequence } from "./use-feed-sequence";
import {
  ViewerAppearanceProvider,
  VIEWER_THEME_KEY,
  useViewerAppearance,
} from "@/components/providers/viewer-appearance";
import { areaBrowse, defaultBrowse, type FeedBrowse } from "@/lib/feed/browse";
import { VIEWER_CHECK_EVENT } from "@/lib/engagement";
import type { FeedSlide } from "@/lib/feed/types";

vi.mock("@/components/listings/content-like-button", () => ({ ContentLikeButton: () => null }));
vi.mock("@/components/brand", () => ({ BrandMark: () => <span>VerifyMzansi</span> }));
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));
// The viewer's list, set by each test.
const feed = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("./use-feed-sequence", () => ({ useFeedSequence: () => feed.current }));
const slide = {
  key: "listings:one",
  id: "one",
  targetType: "listing",
  href: "/listing/one",
  shareTitle: "An item",
  engagement: { views: 1, likes: 0 },
  mapUrl: null,
  contact: { showMessageButton: false },
} as FeedSlide;

describe("desktop profile interactions", () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it("does not copy a cancelled native share", async () => {
    const share = vi.fn().mockRejectedValue(new DOMException("Cancelled", "AbortError"));
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    render(<ImmersiveActionRail slide={slide} views={1} active />);
    fireEvent.click(screen.getByRole("button", { name: "Share this post" }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
  });

  it("copies the canonical link when native sharing is unavailable", async () => {
    render(<ImmersiveActionRail slide={slide} views={1} active />);
    fireEvent.click(screen.getByRole("button", { name: "Share this post" }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        `${window.location.origin}/listing/one`
      )
    );
    expect(await screen.findByRole("button", { name: "Link copied" })).toBeInTheDocument();
  });

  it("announces clipboard failure", async () => {
    vi.mocked(navigator.clipboard.writeText).mockRejectedValue(new Error("Blocked"));
    render(<ImmersiveActionRail slide={slide} views={1} active />);
    fireEvent.click(screen.getByRole("button", { name: "Share this post" }));
    expect(await screen.findByText(/Could not share the page/)).toBeInTheDocument();
  });

  it("discards an unsubmitted filter draft when reopened", () => {
    render(
      <ImmersiveTopBar
        browse={defaultBrowse("market", null)}
        activeArea="market"
        sourceLabel=""
        busy={null}
        error={false}
        notice={null}
        onBrowse={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Unsubmitted" } });
    fireEvent.click(screen.getByRole("button", { name: /^Close$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getByRole("searchbox")).toHaveValue("");
  });

  function renderTopBar(browse: FeedBrowse | null, activeArea: "tourism" | "events") {
    const onBrowse = vi.fn();
    render(
      <ImmersiveTopBar
        browse={browse}
        activeArea={activeArea}
        sourceLabel=""
        busy={null}
        error={false}
        notice={null}
        onBrowse={onBrowse}
      />
    );
    return onBrowse;
  }
  const pressed = () =>
    screen
      .getAllByRole("button", { pressed: true })
      .map((button) => button.getAttribute("aria-label"));

  it("gives Tourism and Events a button each, showing only their own posts", () => {
    const onBrowse = renderTopBar(areaBrowse("tourism", "Gauteng"), "tourism");
    expect(pressed()).toEqual(["Tourism"]);
    fireEvent.click(screen.getByRole("button", { name: "Events" }));
    expect(onBrowse).toHaveBeenCalledWith(areaBrowse("events", "Gauteng"), "section");
    fireEvent.click(screen.getByRole("button", { name: "Tourism" }));
    expect(onBrowse).toHaveBeenLastCalledWith(areaBrowse("tourism", "Gauteng"), "section");
  });

  it("highlights the section of the post on screen when both are mixed or nothing is browsed", () => {
    renderTopBar(defaultBrowse("tourism"), "events");
    expect(pressed()).toEqual(["Events"]);
    cleanup();
    renderTopBar(null, "tourism");
    expect(pressed()).toEqual(["Tourism"]);
  });

  it("offers only the section's own categories, and asks which one first when mixed", () => {
    renderTopBar(areaBrowse("events"), "events");
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getByLabelText("Event category")).toBeEnabled();
    expect(screen.queryByLabelText("Tourism category")).toBeNull();
    expect(screen.queryByText("What are you looking for?")).toBeNull();
    cleanup();

    const onBrowse = renderTopBar(defaultBrowse("tourism"), "events");
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getByLabelText("Category")).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Tourism" }));
    fireEvent.change(screen.getByLabelText("Tourism category"), {
      target: { value: "hotel_resort" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Show posts" }));
    expect(onBrowse).toHaveBeenCalledWith(
      { ...areaBrowse("tourism"), category: "hotel_resort" },
      "filters"
    );
  });

  function AppearanceProbe() {
    const appearance = useViewerAppearance();
    return <button onClick={appearance?.toggle}>{appearance?.theme}</button>;
  }

  it("defaults to dark and remembers a separate viewer preference", () => {
    localStorage.setItem("theme", "light");
    render(
      <ViewerAppearanceProvider>
        <AppearanceProbe />
      </ViewerAppearanceProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "dark" }));
    expect(screen.getByRole("button", { name: "light" })).toBeInTheDocument();
    expect(localStorage.getItem(VIEWER_THEME_KEY)).toBe("light");
    expect(localStorage.getItem("theme")).toBe("light");
  });

  it("reads a remembered appearance", () => {
    localStorage.setItem(VIEWER_THEME_KEY, "light");
    render(
      <ViewerAppearanceProvider>
        <AppearanceProbe />
      </ViewerAppearanceProvider>
    );
    expect(screen.getByRole("button", { name: "light" })).toBeInTheDocument();
  });

  it("still toggles when saving the preference is blocked", () => {
    localStorage.setItem(VIEWER_THEME_KEY, "light");
    const blockedWrite = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    try {
      render(
        <ViewerAppearanceProvider>
          <AppearanceProbe />
        </ViewerAppearanceProvider>
      );
      fireEvent.click(screen.getByRole("button", { name: "light" }));
      expect(screen.getByRole("button", { name: "dark" })).toBeInTheDocument();
    } finally {
      blockedWrite.mockRestore();
    }
  });
});

describe("the end of a browsed section", () => {
  const opened = { ...slide, id: "opened", vertical: "tourism" } as FeedSlide;
  function sequence(items: FeedItem[]): FeedSequence {
    return {
      ready: true,
      sessionId: "session",
      sourceLabel: "",
      returnUrl: null,
      notice: null,
      items,
      open: false,
      totalKnown: items.filter((item) => item.type === "post").length,
      retrySlide: vi.fn(),
      retryGrow: vi.fn(),
      browse: defaultBrowse("business", null),
      browseTo: vi.fn(),
    } as FeedSequence;
  }

  it("shows one message for a section with no posts", () => {
    feed.current = sequence([{ type: "end", terminal: "exhausted" }]);
    render(<ImmersiveViewer initialSlide={opened} />);
    expect(screen.getByText("Nothing here yet")).toBeInTheDocument();
    expect(screen.queryByText("You’re all caught up")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Next|Previous) profile$/ })).toBeNull();
    // Screen readers hear it through the live region already on the page (not "Loading profile").
    const live = document.querySelector('[aria-live="polite"]');
    expect(live?.textContent).toMatch(/^Nothing here yet\. No posts match .+\.$/);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("leaves full screen when a robot check needs a click, so Tab can reach it", () => {
    feed.current = sequence([{ type: "end", terminal: "exhausted" }]);
    const exit = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit });
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: document.body,
    });
    try {
      render(<ImmersiveViewer initialSlide={opened} />);
      act(() => {
        window.dispatchEvent(new CustomEvent(VIEWER_CHECK_EVENT, { detail: { pending: false } }));
      });
      expect(exit).not.toHaveBeenCalled();
      act(() => {
        window.dispatchEvent(new CustomEvent(VIEWER_CHECK_EVENT, { detail: { pending: true } }));
      });
      expect(exit).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
    }
  });

  it("rolls on from the last Business post into Market, keeping the province", async () => {
    const browseTo = vi.fn().mockResolvedValue({ ok: true, firstId: null, lastId: null, count: 0 });
    feed.current = {
      ...sequence([
        {
          type: "post",
          id: "opened",
          ref: { kind: "b", id: "opened" },
          slide: undefined,
          failed: false,
        },
        { type: "end", terminal: "exhausted" },
      ]),
      browse: defaultBrowse("business", "Gauteng"),
      browseTo,
    };
    render(<ImmersiveViewer initialSlide={opened} />);
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Next profile" })[0]);
    });
    // Market first; an empty area is skipped, then Tourism, then Events, then Business again from the top.
    expect(browseTo.mock.calls.map(([browse]) => browse)).toEqual([
      defaultBrowse("market", "Gauteng"),
      areaBrowse("tourism", "Gauteng"),
      areaBrowse("events", "Gauteng"),
      defaultBrowse("business", "Gauteng"),
    ]);
    expect(browseTo.mock.calls[0][1]).toEqual({ skipEmpty: true });
  });

  it("goes back to the Events list from an event opened by a shared link", () => {
    feed.current = sequence([{ type: "end", terminal: "exhausted" }]);
    render(<ImmersiveViewer initialSlide={{ ...opened, kind: "event" } as FeedSlide} />);
    fireEvent.click(screen.getByRole("button", { name: "Close viewer" }));
    expect(push).toHaveBeenCalledWith("/tourism-events?tab=events");
  });

  it("still ends a section that has posts with the end slide", () => {
    feed.current = sequence([
      { type: "post", id: "one", ref: { kind: "b", id: "one" }, slide: undefined, failed: false },
      { type: "end", terminal: "exhausted" },
    ]);
    render(<ImmersiveViewer initialSlide={opened} />);
    expect(screen.getByText("You’re all caught up")).toBeInTheDocument();
    expect(screen.queryByText("Nothing here yet")).not.toBeInTheDocument();
  });
});
