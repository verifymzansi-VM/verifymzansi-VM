/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildFixtureSlides } from "@/app/dev/immersive/fixtures";
import { defaultBrowse } from "@/lib/feed/browse";
import { encodeRef, slideRef } from "@/lib/feed/refs";
import { VideoModeViewer } from "./video-mode-viewer";
import { AUTO_HIDE_MS } from "./use-auto-hide";

vi.mock("@/components/listings/content-like-button", () => ({
  ContentLikeButton: () => <button type="button">Like</button>,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

type Playable = HTMLMediaElement & { __playing?: boolean };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (
    this: Playable
  ) {
    return !this.__playing;
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: Playable) {
    if (!this.__playing) {
      this.__playing = true;
      // Browsers fire "play" after the call returns.
      queueMicrotask(() => this.dispatchEvent(new Event("play")));
    }
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: Playable) {
    if (this.__playing) {
      this.__playing = false;
      queueMicrotask(() => this.dispatchEvent(new Event("pause")));
    }
  });
  window.localStorage.setItem("vm:video:swipe-hint", "1");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const isHidden = (element: Element | null) => Boolean(element?.closest("[inert]"));

async function renderPlaying() {
  // Start on a fixture post that opens on its video.
  const slides = buildFixtureSlides();
  const opening = slides.find((slide) => slide.media[0]?.kind === "video");
  if (!opening) throw new Error("fixtures need a post that opens on a video");
  // With a website, so the post has a More button.
  const first = { ...opening, website: "https://example.co.za" };
  render(
    <VideoModeViewer
      initialBrowse={defaultBrowse(first.vertical)}
      fixtures={[first, ...slides.filter((slide) => slide !== opening)]}
    />
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
  const video = document.querySelector<Playable>("video[data-vm-active-video]");
  expect(video?.__playing).toBe(true);
  return video!;
}

describe("Video mode auto-hide", () => {
  it("after 4 s hides the left column and the top bar; keeps the action bar and the rest", async () => {
    await renderPlaying();
    const root = document.querySelector("[data-chrome]")!;
    expect(root.getAttribute("data-chrome")).toBe("shown");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTO_HIDE_MS);
    });
    expect(root.getAttribute("data-chrome")).toBe("hidden");

    // Hidden: sections and filter, More and Close.
    expect(isHidden(screen.getByRole("navigation", { name: "Sections" }))).toBe(true);
    expect(isHidden(screen.getByRole("button", { name: "Province and filters" }))).toBe(true);
    expect(isHidden(screen.getByRole("button", { name: "More options" }))).toBe(true);
    expect(isHidden(screen.getByRole("button", { name: "Close Video mode" }))).toBe(true);

    // Stay: the action bar (main button and Details), the right column, the title
    // and price, the progress line, sound while muted.
    expect(isHidden(screen.getByRole("link", { name: /^Details/ }))).toBe(false);
    expect(isHidden(screen.getByRole("group", { name: "Post actions" }))).toBe(false);
    expect(isHidden(screen.getByRole("button", { name: /Share this post/ }))).toBe(false);
    expect(isHidden(screen.getByRole("button", { name: "Report this post" }))).toBe(false);
    expect(isHidden(screen.getByRole("heading", { level: 1 }))).toBe(false);
    expect(isHidden(screen.getByRole("slider", { name: "Seek playback" }))).toBe(false);
    expect(isHidden(screen.getByRole("button", { name: "Turn sound on" }))).toBe(false);
  });

  it("a tap while hidden shows the controls and keeps playing; the next tap pauses", async () => {
    const video = await renderPlaying();
    const root = document.querySelector("[data-chrome]")!;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTO_HIDE_MS);
    });
    expect(root.getAttribute("data-chrome")).toBe("hidden");

    // A finger tap (click count 1) on the video, which is "Show controls" while they hide.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Show controls" }), { detail: 1 });
    });
    expect(root.getAttribute("data-chrome")).toBe("shown");
    expect(video.__playing).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Pause video" }), { detail: 1 });
    });
    expect(video.__playing).toBe(false);
    expect(root.getAttribute("data-chrome")).toBe("shown");
  });

  it("while hidden, a keyboard or screen reader press of 'Show controls' shows them, then Pause pauses", async () => {
    const video = await renderPlaying();
    const root = document.querySelector("[data-chrome]")!;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTO_HIDE_MS);
    });
    expect(root.getAttribute("data-chrome")).toBe("hidden");
    expect(screen.queryByRole("button", { name: "Pause video" })).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Show controls" }), { detail: 0 });
    });
    expect(video.__playing).toBe(true);
    expect(root.getAttribute("data-chrome")).toBe("shown");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Pause video" }), { detail: 0 });
    });
    expect(video.__playing).toBe(false);
    expect(root.getAttribute("data-chrome")).toBe("shown");
  });

  it("using a control by keyboard keeps the controls shown", async () => {
    await renderPlaying();
    const root = document.querySelector("[data-chrome]")!;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTO_HIDE_MS - 500);
    });
    await act(async () => {
      fireEvent.keyDown(document.body, { key: "Tab" });
      await vi.advanceTimersByTimeAsync(AUTO_HIDE_MS - 500);
    });
    expect(root.getAttribute("data-chrome")).toBe("shown");
  });

  it.each([
    { width: 360, height: 780 },
    { width: 320, height: 568 },
  ])(
    "at $width px the title sits above a Details row that wrapped onto two lines",
    async ({ width, height }) => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
      const twoRowsTop = height - 28 - (44 + 8 + 44);
      const original = Element.prototype.getBoundingClientRect;
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
        this: Element
      ) {
        return this.hasAttribute("data-vm-details")
          ? ({ top: twoRowsTop, bottom: height - 28, left: 12, right: width - 72 } as DOMRect)
          : original.call(this);
      });
      await renderPlaying();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      const caption = document.querySelector<HTMLElement>("[data-vm-caption='over']")!;
      expect(caption.style.bottom).toBe(`${height - twoRowsTop + 12}px`);
    }
  );

  it("lists the areas in roll-over order with the filter under them", async () => {
    await renderPlaying();
    const nav = screen.getByRole("navigation", { name: "Sections" });
    const names = Array.from(nav.querySelectorAll("button")).map((button) =>
      button.getAttribute("aria-label")
    );
    expect(names).toEqual(["Tourism", "Events", "Business", "Market", "Province and filters"]);
  });

  it("follows the post on screen when tourism and events are mixed, and remembers it", async () => {
    const event = buildFixtureSlides().find((slide) => slide.kind === "event")!;
    window.history.replaceState(null, "", "/video-mode");
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise<Response>(() => {}));
    render(
      <VideoModeViewer
        initialBrowse={defaultBrowse("tourism")}
        start={{ refs: [encodeRef(slideRef(event))], terminal: "exhausted", slide: event }}
      />
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(screen.getByRole("button", { name: "Events" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Tourism" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
    expect(window.localStorage.getItem("vm:video:vertical")).toBe("events");
  });
});

describe("Video mode first post (launch checklist item 42)", () => {
  it("shows the first post read with the page at once, with no request first", async () => {
    const slides = buildFixtureSlides();
    const first = slides.find((slide) => slide.media[0]?.kind === "photo") ?? slides[0]!;
    // A fresh visit: no position left in the address by the tests above.
    window.history.replaceState(null, "", "/video-mode");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() => new Promise<Response>(() => {}));
    render(
      <VideoModeViewer
        initialBrowse={defaultBrowse(first.vertical)}
        start={{ refs: [encodeRef(slideRef(first))], terminal: "exhausted", slide: first }}
      />
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    // No reply ever arrives, yet the first post is on screen.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(first.title);
    const requested = fetchSpy.mock.calls.map(([input]) => String(input));
    expect(requested.some((url) => url.includes("/api/feed/browse"))).toBe(false);
    expect(requested.some((url) => url.includes("/api/feed/slides"))).toBe(false);
  });
});

describe("Video mode swipe and mobile GPU performance", () => {
  it("avoids heavy blur-2xl backdrops on mobile slides and slides smoothly on a single track axis", async () => {
    await renderPlaying();
    // No full-viewport mobile blur-2xl layers that kill mobile GPU frame rates.
    expect(document.querySelectorAll(".blur-2xl")).toHaveLength(0);

    // Individual slides stay positioned in fixed slots while only trackRef animates.
    const slides = Array.from(document.querySelectorAll<HTMLElement>(".vm-slide"));
    expect(slides.length).toBeGreaterThanOrEqual(2);
    for (const slide of slides) {
      expect(slide.style.transition).toBe("");
    }
  });
});
