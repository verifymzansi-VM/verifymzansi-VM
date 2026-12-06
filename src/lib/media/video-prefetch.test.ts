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

  it("fetches the first 256 KB with a Range header and deduplicates repeat calls", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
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
      body: { cancel: vi.fn().mockResolvedValue(undefined) },
    });
    expect(await prefetchVideoStart("https://media.verifymzansi.com/media/retry-me")).toBe(false);

    fetchMock.mockRejectedValueOnce(new TypeError("NetworkError"));
    expect(await prefetchVideoStart("https://media.verifymzansi.com/media/retry-me")).toBe(false);

    fetchMock.mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    expect(await prefetchVideoStart("https://media.verifymzansi.com/media/retry-me")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
