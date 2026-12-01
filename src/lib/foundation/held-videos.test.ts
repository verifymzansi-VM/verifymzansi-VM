import { describe, expect, it, vi } from "vitest";
import type { FoundationAuthenticatedApi } from "./authenticated-api";

vi.mock("server-only", () => ({}));
const { heldVideoUrl, readHeldVideos, withHeldVideos } = await import("./held-videos");

const post = "0f8fad5b-d9cb-469f-a165-70867728950e";
const key = "media/7c9e6679-7425-40de-944b-e07fc1f90ae7";
const other = "media/16fd2706-8baf-433b-82eb-8c7fada847da";
const host = "https://media.verifymzansi.com";

describe("withHeldVideos", () => {
  it("plays a held video through the signed-in route and says it is processing", () => {
    const row = { videos: [`${host}/${key}`, `${host}/${other}`], cover_video: `${host}/${key}` };
    expect(withHeldVideos(row, post, [{ objectKey: key, state: "processing" }])).toEqual({
      videos: [heldVideoUrl(post, key), `${host}/${other}`],
      cover_video: heldVideoUrl(post, key),
      video_status: "processing",
    });
    expect(heldVideoUrl(post, key)).toBe(`/api/media/held/${post}/${key.slice(6)}`);
  });

  it("says 'failed' when any held video gave up, and leaves other posts alone", () => {
    const row = { videos: [`${host}/${key}`] };
    expect(
      withHeldVideos(row, post, [
        { objectKey: key, state: "failed" },
        { objectKey: other, state: "processing" },
      ]).video_status
    ).toBe("failed");
    expect(withHeldVideos(row, post, undefined)).toBe(row);
  });
});

describe("readHeldVideos", () => {
  it("groups the database's answer by post, and leaves them out when the read fails", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        data: [{ post_id: post, object_key: key, state: "processing" }],
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
    const api = { rpc } as unknown as FoundationAuthenticatedApi;
    expect((await readHeldVideos(api, [post])).get(post)).toEqual([
      { objectKey: key, state: "processing" },
    ]);
    expect(rpc).toHaveBeenCalledWith("held_videos", { p_posts: [post] }, { get: false });
    expect((await readHeldVideos(api, [post])).size).toBe(0);
    expect((await readHeldVideos(api, [])).size).toBe(0);
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
