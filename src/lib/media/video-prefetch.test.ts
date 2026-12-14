import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  prefetchVideoStart,
  resetVideoPrefetchForTests,
  VIDEO_PREFETCH_BYTES,
} from "./video-prefetch";

describe("prefetchVideoStart", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    resetVideoPrefetchForTests();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetches the first 256 KB with a 206 Range response and deduplicates repeat calls", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 206,
      arrayBuffer: async () => new ArrayBuffer(16),
    });

    const first = await prefetchVideoStart("https://media.verifymzansi.com/media/abc-123#light");
    const second = await prefetchVideoStart("https://media.verifymzansi.com/media/abc-123");

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://media.verifymzansi.com/media/abc-123",
      expect.objectContaining({
        method: "GET",
        headers: { Range: `bytes=0-${VIDEO_PREFETCH_BYTES - 1}` },
      })
    );
  });

  it("cancels and rejects non-206 responses (such as 200 OK full-file replies)", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { cancel },
      arrayBuffer: vi.fn(),
    });

    expect(await prefetchVideoStart("https://media.verifymzansi.com/media/full-200")).toBe(false);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("bounds 206 stream reads to VIDEO_PREFETCH_BYTES and cancels oversized streams", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    const releaseLock = vi.fn();
    let reads = 0;
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 206,
      body: {
        getReader: () => ({
          read: vi.fn(async () => {
            reads += 1;
            return { done: false, value: new Uint8Array(VIDEO_PREFETCH_BYTES) };
          }),
          cancel,
          releaseLock,
        }),
      },
    });

    expect(await prefetchVideoStart("https://media.verifymzansi.com/media/bounded-206")).toBe(true);
    expect(reads).toBe(2);
    expect(cancel).toHaveBeenCalledOnce();
    expect(releaseLock).toHaveBeenCalledOnce();
  });

  it("skips fetch prefetch on iOS WebKit where AVFoundation bypasses the Fetch cache", async () => {
    const originalUA = navigator.userAgent;
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15",
    });
    try {
      expect(await prefetchVideoStart("https://media.verifymzansi.com/media/ios-skip")).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(navigator, "userAgent", { configurable: true, value: originalUA });
    }
  });

  it("skips non-network URLs (blob:, data:, empty) and aborted signals", async () => {
    const controller = new AbortController();
    controller.abort();

    expect(await prefetchVideoStart(undefined)).toBe(false);
    expect(await prefetchVideoStart("blob:https://verifymzansi.com/123")).toBe(false);
    expect(await prefetchVideoStart("data:video/mp4;base64,AAAA")).toBe(false);
    expect(
      await prefetchVideoStart("https://media.verifymzansi.com/media/x", controller.signal)
    ).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("silently returns false on HTTP or network errors and allows retry later", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      body: { cancel: vi.fn().mockResolvedValue(undefined) },
    });
    expect(await prefetchVideoStart("https://media.verifymzansi.com/media/retry-me")).toBe(false);

    fetchMock.mockRejectedValueOnce(new TypeError("NetworkError"));
    expect(await prefetchVideoStart("https://media.verifymzansi.com/media/retry-me")).toBe(false);

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 206,
      arrayBuffer: async () => new ArrayBuffer(8),
    });
    expect(await prefetchVideoStart("https://media.verifymzansi.com/media/retry-me")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
