import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { VideoViewTracker } from "./video-view-tracker";
import { resetContentViewQueueForTests, trackContentView } from "@/lib/views/content-views";

const id = "00000000-0000-4000-8000-000000000123";
const fetchMock = vi.fn();

let now = Date.now();

function play(video: HTMLVideoElement, seconds: number, duration = 60) {
  Object.defineProperty(video, "paused", { configurable: true, value: false });
  Object.defineProperty(video, "duration", { configurable: true, value: duration });
  fireEvent.playing(video);
  for (let i = 0; i < seconds; i++) {
    now += 500;
    video.currentTime += 0.5;
    fireEvent.timeUpdate(video);
    now += 500;
    video.currentTime += 0.5;
    fireEvent.timeUpdate(video);
  }
}

async function flushQueue() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100);
  });
}

function sentEvents() {
  return fetchMock.mock.calls.flatMap((call) => JSON.parse(call[1].body).events);
}

function renderVideo(props = {}) {
  const result = render(
    <VideoViewTracker targetId={id} targetType="listing" surface="showroom:home" {...props}>
      <video src="/test.mp4" />
    </VideoViewTracker>
  );
  return { ...result, video: result.container.querySelector("video")! };
}

describe("VideoViewTracker", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    now += 31 * 60 * 1000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    localStorage.clear();
    resetContentViewQueueForTests();
    fetchMock.mockReset().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, counted: [id] }),
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const cardPlay = { type: "listing", id, source: "video", surface: "showroom:home" };

  it("counts a card play after 2 seconds in a row, once", async () => {
    const { video } = renderVideo({ countPlays: true });
    play(video, 1);
    await flushQueue();
    expect(fetchMock).not.toHaveBeenCalled();
    play(video, 3);
    await flushQueue();
    expect(sentEvents()).toEqual([cardPlay]);
    play(video, 5);
    await flushQueue();
    expect(sentEvents()).toHaveLength(1);
  });

  it.each(["pause", "waiting", "seeking"] as const)(
    "starts the 2 seconds again after a %s",
    async (interruption) => {
      const { video } = renderVideo({ countPlays: true });
      play(video, 1);
      fireEvent[interruption](video);
      play(video, 1);
      await flushQueue();
      expect(fetchMock).not.toHaveBeenCalled();
      play(video, 2);
      await flushQueue();
      expect(sentEvents()).toEqual([cardPlay]);
    }
  );

  it("counts a video shorter than 2 seconds once it has played through", async () => {
    const { video } = renderVideo({ countPlays: true });
    play(video, 1, 1);
    await flushQueue();
    expect(sentEvents()).toContainEqual(cardPlay);
  });

  it("without countPlays (post pages) sends no plain play and never blocks a later page view", async () => {
    const { video } = renderVideo();
    play(video, 3, 60);
    await flushQueue();
    expect(fetchMock).not.toHaveBeenCalled();

    const pageView = trackContentView({ type: "listing", id, source: "page", surface: "detail" });
    await flushQueue();
    await expect(pageView).resolves.toBe(true);
    expect(sentEvents()).toEqual([{ type: "listing", id, source: "page", surface: "detail" }]);
  });

  it("does not credit paused, stalled, or sought jumps toward engaged time", async () => {
    const { video } = renderVideo();
    play(video, 10, 120);
    fireEvent.pause(video);
    now += 25_000;
    fireEvent.waiting(video);
    // Browsers update currentTime before firing "seeking".
    video.currentTime = 50;
    fireEvent.seeking(video);
    play(video, 10, 120);
    await flushQueue();
    expect(fetchMock).not.toHaveBeenCalled();
    play(video, 10, 120);
    await flushQueue();
    expect(sentEvents()).toEqual([
      { type: "listing", id, source: "video", surface: "showroom:home", engaged: true },
    ]);
  });

  it("does not credit playback in a hidden tab", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("hidden");
    const { video } = renderVideo();
    play(video, 35, 60);
    await flushQueue();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends an engaged signal once 90% of a short video has played", async () => {
    const { video } = renderVideo();
    Object.defineProperty(video, "paused", { configurable: true, value: false });
    Object.defineProperty(video, "duration", { configurable: true, value: 10 });
    fireEvent.playing(video);
    for (let i = 0; i < 8; i++) {
      now += 1000;
      video.currentTime += 1;
      fireEvent.timeUpdate(video);
    }
    await flushQueue();
    expect(fetchMock).not.toHaveBeenCalled();
    now += 1000;
    video.currentTime = 9;
    fireEvent.timeUpdate(video);
    await flushQueue();
    expect(sentEvents()).toEqual([
      { type: "listing", id, source: "video", surface: "showroom:home", engaged: true },
    ]);
  });

  it("sends one engaged signal after 30 seconds, at most once per 30 minutes", async () => {
    const first = renderVideo();
    play(first.video, 31, 120);
    await flushQueue();
    expect(sentEvents()).toEqual([
      { type: "listing", id, source: "video", surface: "showroom:home", engaged: true },
    ]);
    first.unmount();

    const again = renderVideo();
    play(again.video, 31, 120);
    await flushQueue();
    expect(sentEvents()).toHaveLength(1);

    now += 31 * 60 * 1000;
    play(again.video, 31, 120);
    await flushQueue();
    expect(sentEvents()).toHaveLength(2);
  });

  it.each([
    ["listing", "listing"],
    ["mzansi-business", "business"],
    ["tourism-events", "promotion"],
  ])("identifies %s cards from their link", async (section, type) => {
    const { video } = renderVideo({
      targetId: undefined,
      targetType: undefined,
      href: `/${section}/${id}`,
    });
    play(video, 30, 60);
    await flushQueue();
    expect(sentEvents()[0]).toMatchObject({ id, type, engaged: true });
  });

  it("uses the explicit target over an ambiguous tourism link", async () => {
    const { video } = renderVideo({
      targetId: id,
      targetType: "business",
      href: `/tourism-events/${id}`,
    });
    play(video, 30, 60);
    await flushQueue();
    expect(sentEvents()[0]).toMatchObject({ id, type: "business", engaged: true });
  });

  it("does not track review previews or placeholder cards", async () => {
    play(renderVideo({ enabled: false }).video, 35, 60);
    play(renderVideo({ targetId: undefined, targetType: undefined, href: "#" }).video, 35, 60);
    await flushQueue();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
