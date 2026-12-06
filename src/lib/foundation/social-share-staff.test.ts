/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readShareablePosts } from "./social-share-staff";
import type { FoundationAuthenticatedApi } from "./authenticated-api";

const rpc = vi.fn();
const api = { rpc } as unknown as FoundationAuthenticatedApi;
const live = "11111111-1111-4111-8111-111111111111",
  gone = "33333333-3333-4333-8333-333333333333";
const shareable = {
  post_id: live,
  kind: "event",
  area: "tourism_events",
  title: "Jazz on the lawn",
  public_path: `/tourism-events/${live}`,
  shared_since: "2026-12-06T08:00:00.123456+00:00",
};
const withdrawn = {
  post_id: gone,
  kind: null,
  area: null,
  title: null,
  public_path: null,
  shared_since: "2026-12-06T08:00:00+00:00",
  withdrawn_at: "2026-12-07T08:00:00+00:00",
};

beforeEach(() => vi.clearAllMocks());

describe("readShareablePosts", () => {
  it("reads both lists with the largest limit", async () => {
    rpc.mockResolvedValueOnce({
      data: { shareable: [shareable], withdrawn_recently: [withdrawn] },
      error: null,
    });
    expect(await readShareablePosts(api)).toEqual({
      shareable: [
        {
          postId: live,
          area: "tourism_events",
          title: "Jazz on the lawn",
          publicPath: `/tourism-events/${live}`,
          sharedSince: shareable.shared_since,
        },
      ],
      withdrawnRecently: [
        {
          postId: gone,
          area: null,
          title: null,
          publicPath: null,
          sharedSince: withdrawn.shared_since,
          withdrawnAt: withdrawn.withdrawn_at,
        },
      ],
      truncated: false,
    });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      "list_shareable_posts",
      { p_limit: 500 },
      { get: false }
    );
  });

  it("refuses an answer that carries the poster or an off-site path", async () => {
    for (const data of [
      { shareable: [{ ...shareable, owner_id: gone }], withdrawn_recently: [] },
      {
        shareable: [{ ...shareable, public_path: "https://example.com/x" }],
        withdrawn_recently: [],
      },
      { shareable: [], withdrawn_recently: [], contact: "x" },
    ]) {
      rpc.mockResolvedValueOnce({ data, error: null });
      await expect(readShareablePosts(api)).rejects.toThrow();
    }
  });

  it("says when a list reached the limit", async () => {
    rpc.mockResolvedValueOnce({
      data: { shareable: Array(500).fill(shareable), withdrawn_recently: [] },
      error: null,
    });
    expect((await readShareablePosts(api)).truncated).toBe(true);
  });
});
