import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetContentViewQueueForTests,
  trackContentView,
  trackContentViewAfterDwell,
} from "./content-views";

const ID = "00000000-0000-4000-8000-000000000123";
const ID_2 = "00000000-0000-4000-8000-000000000124";
const ID_3 = "00000000-0000-4000-8000-000000000125";
const ID_4 = "00000000-0000-4000-8000-000000000126";
const challenge = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/components/engagement/viewer-challenge", () => ({
  obtainViewerIdentifier: challenge,
  RETRY_AFTER_FAILURE_MS: 10 * 60 * 1000,
}));

describe("trackContentView", () => {
  const fetchMock = vi.fn();
  const beaconMock = vi.fn(() => true);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    localStorage.clear();
    resetContentViewQueueForTests();
    fetchMock.mockReset().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, counted: [ID] }),
    });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: beaconMock });
    beaconMock.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends once per post per 30 minutes and credits the count once", async () => {
    const first = trackContentView({ type: "listing", id: ID, source: "page" });
    const repeat = trackContentView({ type: "listing", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1100);

    await expect(first).resolves.toBe(true);
    await expect(repeat).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).events).toHaveLength(1);
  });

  it("sends a card play once, and it never blocks a later page view", async () => {
    const cardPlay = trackContentView({
      type: "business",
      id: ID,
      source: "video",
      surface: "showroom:home",
    });
    const replay = trackContentView({ type: "business", id: ID, source: "video" });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(cardPlay).resolves.toBe(true);
    await expect(replay).resolves.toBe(false);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).events).toEqual([
      { type: "business", id: ID, source: "video", surface: "showroom:home" },
    ]);
    fetchMock.mockClear();

    const pageView = trackContentView({
      type: "business",
      id: ID,
      source: "page",
      surface: "detail",
    });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(pageView).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).events).toEqual([
      { type: "business", id: ID, source: "page", surface: "detail" },
    ]);
  });

  it("does not send a card play of a post whose page was already viewed", async () => {
    void trackContentView({ type: "listing", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1100);
    const cardPlay = trackContentView({ type: "listing", id: ID, source: "video" });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(cardPlay).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("tracks engaged video signals independently from page views", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, counted: [ID] }),
    });
    const engagedFirst = trackContentView({
      type: "listing",
      id: ID,
      source: "video",
      engaged: true,
    });
    const pageAfter = trackContentView({ type: "listing", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(engagedFirst).resolves.toBe(true);
    await expect(pageAfter).resolves.toBe(false); // same post credited once per response
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).events).toEqual([
      { type: "listing", id: ID, source: "video", engaged: true },
      { type: "listing", id: ID, source: "page" },
    ]);

    // Separate order: page view first, then engaged video signal later.
    localStorage.clear();
    resetContentViewQueueForTests();
    fetchMock.mockClear();
    const pageFirst = trackContentView({ type: "listing", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(pageFirst).resolves.toBe(true);

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, counted: [] }) });
    const engagedLater = trackContentView({
      type: "listing",
      id: ID,
      source: "video",
      engaged: true,
    });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(engagedLater).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).events).toEqual([
      { type: "listing", id: ID, source: "video", engaged: true },
    ]);
  });

  it("heals legacy markers stored without a page flag so poisoned cards still count", async () => {
    localStorage.setItem(
      `vmz:view:listing:${ID}`,
      JSON.stringify({ at: Date.now(), engaged: false })
    );
    const pageView = trackContentView({ type: "listing", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(pageView).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("splits batches at MAX_BATCH (3) so the server never truncates views", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, counted: [ID, ID_2, ID_3] }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, counted: [ID_4] }) });
    const views = [ID, ID_2, ID_3, ID_4].map((id) =>
      trackContentView({ type: "listing", id, source: "page" })
    );
    await vi.advanceTimersByTimeAsync(1100);
    await expect(Promise.all(views)).resolves.toEqual([true, true, true, true]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).events).toHaveLength(3);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).events).toHaveLength(1);
  });

  it("sends at once when the page is hidden and does not lock out a later retry in storage", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const key = `vmz:view:business:${ID}`;
    void trackContentView({ type: "business", id: ID, source: "page", surface: "detail" });
    expect(beaconMock).not.toHaveBeenCalled();

    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));

    expect(beaconMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    // Persistent storage is cleared so a missing-cookie beacon can retry on the next visit.
    expect(localStorage.getItem(key)).toBeNull();
    // Same page still dedupes in memory.
    visibility.mockReturnValue("visible");
    const samePage = trackContentView({
      type: "business",
      id: ID,
      source: "page",
      surface: "detail",
    });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(samePage).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a new browser gets its identifier (one check) and sends once more", async () => {
    challenge.mockClear().mockResolvedValue(true);
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ok: true, counted: [], needs_challenge: true }),
    });
    const view = trackContentView({ type: "listing", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(view).resolves.toBe(true);
    expect(challenge).toHaveBeenCalledTimes(1);
    // Counting a view never shows the "Verify you are human" box.
    expect(challenge).toHaveBeenCalledWith({ interactive: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].body).toBe(fetchMock.mock.calls[0][1].body);
  });

  it("sends only once more, and not at all when the check fails", async () => {
    challenge.mockClear().mockResolvedValue(true);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, counted: [], needs_challenge: true }),
    });
    const view = trackContentView({ type: "listing", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(view).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    resetContentViewQueueForTests();
    localStorage.clear();
    fetchMock.mockClear();
    challenge.mockClear().mockResolvedValue(false);
    const refused = trackContentView({ type: "business", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(refused).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a view the server did not count for a missing check is not kept as sent", async () => {
    challenge.mockClear().mockResolvedValue(false);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, counted: [], needs_challenge: true }),
    });
    const key = `vmz:view:listing:${ID}`;
    const view = trackContentView({ type: "listing", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(view).resolves.toBe(false);
    expect(localStorage.getItem(key)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Scrolling back on the same page sends nothing more while the check waits.
    const scrollBack = trackContentView({ type: "listing", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(scrollBack).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Once the check may run again (10 minutes), the view is sent again.
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 10 * 60 * 1000 + 1);
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true, counted: [ID] }) });
    const later = trackContentView({ type: "listing", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(later).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("the next open of the page (a reload) sends an uncounted view again", async () => {
    challenge.mockClear().mockResolvedValue(false);
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ok: true, counted: [], needs_challenge: true }),
    });
    await Promise.all([
      trackContentView({ type: "listing", id: ID, source: "page" }),
      vi.advanceTimersByTimeAsync(1100),
    ]);
    resetContentViewQueueForTests(); // a reload: memory is new, storage kept
    const reopened = trackContentView({ type: "listing", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(reopened).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("forgets the send after a failure so a later play can retry", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await Promise.all([
      trackContentView({ type: "listing", id: ID, source: "page" }),
      vi.advanceTimersByTimeAsync(1100),
    ]);

    const retry = trackContentView({ type: "listing", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(retry).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("trackContentViewAfterDwell", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    localStorage.clear();
    resetContentViewQueueForTests();
    fetchMock.mockReset().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, counted: [ID] }),
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends a page view only after two seconds visible", async () => {
    const counted = vi.fn();
    trackContentViewAfterDwell({ type: "business", id: ID, source: "page" }, counted);
    await vi.advanceTimersByTimeAsync(1900);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(counted).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when the page is left first, and restarts after a hidden tab", async () => {
    const cancel = trackContentViewAfterDwell({ type: "business", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1500);
    cancel();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchMock).not.toHaveBeenCalled();

    const visibility = vi.spyOn(document, "visibilityState", "get");
    trackContentViewAfterDwell({ type: "business", id: ID, source: "page" });
    await vi.advanceTimersByTimeAsync(1500);
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchMock).not.toHaveBeenCalled();
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(3100);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("can still notify onCounted when cancelled after the 2-second dwell already queued", async () => {
    const counted = vi.fn();
    const cancel = trackContentViewAfterDwell(
      { type: "business", id: ID, source: "page" },
      counted,
      { notifyAfterCancel: true }
    );
    await vi.advanceTimersByTimeAsync(2050);
    // Swipe away after 2s dwell while the batch flush is still pending.
    cancel();
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(counted).toHaveBeenCalledTimes(1);
  });
});
