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

  it("plays a withheld video through the signed-in route with no processing message", () => {
    const row = { videos: [`${host}/${key}#light`], cover_video: `${host}/${key}` };
    expect(withHeldVideos(row, post, [{ objectKey: key, state: "withheld" }])).toEqual({
      videos: [heldVideoUrl(post, key)],
      cover_video: heldVideoUrl(post, key),
    });
  });
});

describe("readHeldVideos", () => {
  it("groups held and withheld videos by post, and leaves out a read that fails", async () => {
    const answers: Record<string, unknown[]> = {
      held_videos: [{ post_id: post, object_key: key, state: "processing" }],
      withheld_videos: [{ post_id: post, object_key: other }],
    };
    let failing = "";
    const rpc = vi.fn(async (command: string) =>
      command === failing
        ? { data: null, error: { code: "PGRST202" } }
        : { data: answers[command], error: null }
    );
    const api = { rpc } as unknown as FoundationAuthenticatedApi;
    expect((await readHeldVideos(api, [post])).get(post)).toEqual([
      { objectKey: key, state: "processing" },
      { objectKey: other, state: "withheld" },
    ]);
    expect(rpc).toHaveBeenCalledWith("held_videos", { p_posts: [post] }, { get: false });
    expect(rpc).toHaveBeenCalledWith("withheld_videos", { p_posts: [post] }, { get: false });
    failing = "withheld_videos";
    expect((await readHeldVideos(api, [post])).get(post)).toEqual([
      { objectKey: key, state: "processing" },
    ]);
    failing = "held_videos";
    expect((await readHeldVideos(api, [post])).get(post)).toEqual([
      { objectKey: other, state: "withheld" },
    ]);
    expect((await readHeldVideos(api, [])).size).toBe(0);
    expect(rpc).toHaveBeenCalledTimes(6);
  });
});
