/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../../workers/media-playback";

const address = "https://media.verifymzansi.com/media/22222222-2222-4222-8222-222222222222";
const player = { "sec-fetch-dest": "video", "sec-fetch-site": "same-site" };

function fetchVideo(headers: Record<string, string>, status = 200, type = "video/mp4") {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response("clip", {
          status,
          headers: { "content-type": type, "content-range": "bytes 0-3/10" },
        })
    )
  );
  return worker.fetch(new Request(address, { headers }));
}
afterEach(() => vi.unstubAllGlobals());

describe("Media custom domain", () => {
  it.each<Record<string, string>>([
    {},
    { "sec-fetch-site": "none", "sec-fetch-dest": "document" },
    { ...player, "sec-fetch-site": "cross-site" },
    { ...player, "sec-fetch-dest": "empty", range: "bytes=0-" },
    { referer: "https://verifymzansi.com.example.org/" },
  ])("refuses direct and off-site reads %j", async (headers) => {
    const res = await fetchVideo(headers);
    expect(res.status).toBe(403);
    expect(res.body).toBeNull();
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
  it("supports OS video decoders only for playback ranges without browser metadata", async () => {
    for (const agent of ["NSPlayer/12.00 WMFSDK/12.00", "AppleCoreMedia/1.0"]) {
      const native = { "user-agent": agent, range: "bytes=0-" };
      expect((await fetchVideo(native, 206)).status).toBe(206);
      expect((await fetchVideo({ "user-agent": agent })).status).toBe(403);
      expect((await fetchVideo({ ...native, "sec-fetch-site": "cross-site" }, 206)).status).toBe(
        403
      );
      expect((await fetchVideo({ ...native, "sec-fetch-dest": "document" }, 206)).status).toBe(403);
    }
  });
  it("does not turn a download query into playback", async () => {
    const res = await worker.fetch(new Request(address + "?download=test", { headers: player }));
    expect(res.status).toBe(403);
  });
  it("keeps player bytes, seeking headers and older same-site playback", async () => {
    const res = await fetchVideo({ ...player, range: "bytes=0-3" }, 206);
    expect(res.status).toBe(206);
    expect(await res.text()).toBe("clip");
    expect(res.headers.get("content-range")).toBe("bytes 0-3/10");
    expect(res.headers.get("content-disposition")).toBe("inline");
    expect(res.headers.get("cross-origin-resource-policy")).toBe("same-site");
    expect((await fetchVideo({ referer: "https://www.verifymzansi.com/" })).status).toBe(200);
  });
  it("only permits a bounded warmup fetch and preserves image delivery", async () => {
    const prefetch = { ...player, "sec-fetch-dest": "empty", range: "bytes=0-262143" };
    expect((await fetchVideo(prefetch, 206)).status).toBe(206);
    expect((await fetchVideo(prefetch)).status).toBe(403);
    expect((await fetchVideo({}, 200, "image/jpeg")).status).toBe(200);
  });
});
