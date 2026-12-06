/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  changeSocialSharePosting,
  readSocialSharePostings,
  socialSharePostingRefusal,
} from "./social-share-postings";
import { FoundationStaffCommandError } from "./staff-command";
import type { FoundationAuthenticatedApi } from "./authenticated-api";

vi.mock("server-only", () => ({}));

const rpc = vi.fn();
const api = { rpc } as unknown as FoundationAuthenticatedApi;
const live = "11111111-1111-4111-8111-111111111111",
  gone = "33333333-3333-4333-8333-333333333333";
const posted = {
  post_id: live,
  platform: "facebook",
  posted_at: "2026-12-06T08:00:00.123456+00:00",
  posted_by_me: true,
  posted_by_name: "Thabo M.",
  kind: "event",
  area: "tourism_events",
  title: "Jazz on the lawn",
  public_path: `/tourism-events/${live}`,
  shareable: true,
};
const deleted = {
  ...posted,
  post_id: gone,
  platform: "tiktok",
  posted_by_me: false,
  posted_by_name: null,
  kind: null,
  area: null,
  title: null,
  public_path: null,
  shareable: false,
};

beforeEach(() => vi.clearAllMocks());

describe("readSocialSharePostings", () => {
  it("reads every current mark with the largest limit", async () => {
    rpc.mockResolvedValueOnce({ data: { items: [posted, deleted] }, error: null });
    expect(await readSocialSharePostings(api)).toEqual({
      items: [
        {
          postId: live,
          platform: "facebook",
          postedAt: posted.posted_at,
          postedByMe: true,
          postedByName: "Thabo M.",
          area: "tourism_events",
          title: "Jazz on the lawn",
          publicPath: `/tourism-events/${live}`,
          shareable: true,
        },
        {
          postId: gone,
          platform: "tiktok",
          postedAt: posted.posted_at,
          postedByMe: false,
          postedByName: null,
          area: null,
          title: null,
          publicPath: null,
          shareable: false,
        },
      ],
      truncated: false,
    });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      "list_social_share_postings",
      { p_limit: 2000 },
      { get: false }
    );
  });

  it.each([
    ["an unknown key", { ...posted, owner_phone: "+27820000000" }],
    ["an unknown account", { ...posted, platform: "twitter" }],
    ["another site's path", { ...posted, public_path: "https://example.com/x" }],
  ])("refuses a mark with %s", async (_name, row) => {
    rpc.mockResolvedValueOnce({ data: { items: [row] }, error: null });
    await expect(readSocialSharePostings(api)).rejects.toBeInstanceOf(FoundationStaffCommandError);
  });

  it("says when the read reached its limit", async () => {
    rpc.mockResolvedValueOnce({
      data: { items: Array.from({ length: 2000 }, () => posted) },
      error: null,
    });
    expect((await readSocialSharePostings(api)).truncated).toBe(true);
  });

  it("asks staff to verify their authenticator again", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { code: "42501", message: "staff second-factor verification expired" },
    });
    await expect(readSocialSharePostings(api)).rejects.toMatchObject({ mfaRequired: true });
  });
});

describe("changeSocialSharePosting", () => {
  const saved = {
    post_id: live,
    platform: "instagram",
    posted: true,
    recorded_at: "2026-12-06T08:00:00+00:00",
    repeated: false,
  };

  it("marks a post as posted on one account", async () => {
    rpc.mockResolvedValueOnce({ data: saved, error: null });
    expect(
      await changeSocialSharePosting(api, {
        action: "mark",
        postId: live.toUpperCase(),
        platform: "instagram",
      })
    ).toEqual({ postId: live, platform: "instagram", posted: true, recordedAt: saved.recorded_at });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      "mark_social_share_posting",
      { p_post_id: live, p_platform: "instagram" },
      { get: false }
    );
  });

  it("clears a mark, also one that was never there", async () => {
    rpc.mockResolvedValueOnce({
      data: { ...saved, posted: false, recorded_at: null, repeated: true },
      error: null,
    });
    expect(
      await changeSocialSharePosting(api, { action: "clear", postId: live, platform: "instagram" })
    ).toEqual({ postId: live, platform: "instagram", posted: false, recordedAt: null });
    expect(rpc.mock.calls[0][0]).toBe("clear_social_share_posting");
  });

  it("refuses a request it cannot read before calling the database", async () => {
    for (const input of [
      { action: "mark", postId: live, platform: "twitter" },
      { action: "delete", postId: live, platform: "facebook" },
      { action: "mark", postId: "x", platform: "facebook" },
      { action: "mark", postId: live, platform: "facebook", extra: 1 },
    ]) {
      const error = await changeSocialSharePosting(api, input).catch((e: unknown) => e);
      expect(socialSharePostingRefusal(error)).toMatchObject({
        status: 422,
        reason: "social_share_posting_invalid",
      });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("explains a post that may not be shared now", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: "PT409",
        message: "this post may not be shared now",
        details: "social_share_not_shareable",
      },
    });
    const error = await changeSocialSharePosting(api, {
      action: "mark",
      postId: live,
      platform: "facebook",
    }).catch((e: unknown) => e);
    expect(socialSharePostingRefusal(error)).toMatchObject({
      status: 409,
      reason: "social_share_not_shareable",
    });
  });

  it("sends staff to verify again, and refuses an answer for another post", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { code: "42501", message: "staff second-factor verification expired" },
    });
    const mfa = await changeSocialSharePosting(api, {
      action: "mark",
      postId: live,
      platform: "facebook",
    }).catch((e: unknown) => e);
    expect(socialSharePostingRefusal(mfa)).toMatchObject({
      status: 403,
      code: "step_up_required",
      redirectUrl: "/staff/two-step",
      error: "Verify your authenticator again, then reload this page.",
    });
    rpc.mockResolvedValueOnce({ data: { ...saved, post_id: gone }, error: null });
    await expect(
      changeSocialSharePosting(api, { action: "mark", postId: live, platform: "instagram" })
    ).rejects.toThrow("Social share posting answer changed");
  });

  it("words the database's refusals for this page, never a queue", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: "22023",
        message: "post and social media account required",
        details: "social_share_posting_invalid",
      },
    });
    const invalid = await changeSocialSharePosting(api, {
      action: "clear",
      postId: live,
      platform: "facebook",
    }).catch((e: unknown) => e);
    expect(socialSharePostingRefusal(invalid)).toEqual({
      status: 422,
      error: "This post or account could not be recognised. Reload this page and try again.",
      reason: "social_share_posting_invalid",
    });
    for (const error of [
      new FoundationStaffCommandError(503, "The item could not be confirmed. Reload the queue."),
      new FoundationStaffCommandError(403, "Staff access or the claim changed. Reload the queue."),
    ])
      expect(socialSharePostingRefusal(error)?.error).not.toMatch(/queue/);
  });
});
