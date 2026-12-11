import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildVerificationSummary, unbadgedBusinessIds } from "./verification-summary";
import { readMyBusinessChecks } from "./business-seen";
import { listRestoredOwnerPosts } from "./restored-owner-posts";

vi.mock("server-only", () => ({}));
vi.mock("./server-session", () => ({ readFoundationServerSession: vi.fn() }));
vi.mock("./restored-owner-posts", () => ({ listRestoredOwnerPosts: vi.fn() }));
vi.mock("./business-seen", () => ({ readMyBusinessChecks: vi.fn() }));

const NOW = Date.parse("2026-12-11T08:00:00Z");
const api = {} as never;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const post = (n: number, status = "live", deletes_at: string | null = null) => ({
  id: id(n),
  status,
  deletes_at,
  content: { title: `Post ${n}` },
});
const checks = (n: number, cases: unknown[] = [], idReviewed = true) => ({
  business: { id: id(n), name: `Business ${n}` },
  stickers: { idReviewed, cipc: null, seen: null },
  cases,
  linkable: [],
});

beforeEach(() => vi.clearAllMocks());

describe("buildVerificationSummary", () => {
  it("skips drafts, rejected, archived and deleting posts, and sorts needs you first", async () => {
    vi.mocked(listRestoredOwnerPosts).mockResolvedValue([
      post(1),
      post(2, "draft"),
      post(3, "pending_moderation"),
      post(4, "live", "2026-12-20T00:00:00Z"),
      post(5, "rejected"),
    ] as never);
    vi.mocked(readMyBusinessChecks).mockImplementation(async (_api, businessId) =>
      businessId === id(3)
        ? (checks(3, [
            {
              kind: "cipc",
              status: "info_requested",
              route: "director",
              reasonCode: null,
              note: null,
              createdAt: "2026-12-10T08:00:00Z",
              decidedAt: null,
              expiresAt: null,
              messages: [{ body: "never sent to the hub" }],
            },
          ]) as never)
        : (checks(1) as never)
    );
    const summary = await buildVerificationSummary(api, NOW);
    expect(readMyBusinessChecks).toHaveBeenCalledTimes(2);
    expect(summary.total).toBe(2);
    expect(summary.idReviewed).toBe(true);
    expect(summary.businesses.map((b) => [b.name, b.public, b.cipc.state])).toEqual([
      ["Business 3", false, "needs_you"],
      ["Business 1", true, "not_started"],
    ]);
    // Summary fields only: no messages.
    expect(JSON.stringify(summary)).not.toContain("never sent");
    // Only live businesses with nothing open are nudged.
    expect(unbadgedBusinessIds(summary)).toEqual([id(1)]);
  });

  it("caps the shown businesses at 10 and reports the total", async () => {
    vi.mocked(listRestoredOwnerPosts).mockResolvedValue(
      Array.from({ length: 12 }, (_, i) => post(i + 1)) as never
    );
    vi.mocked(readMyBusinessChecks).mockImplementation(
      async (_api, businessId) => checks(Number(businessId.slice(-2))) as never
    );
    const summary = await buildVerificationSummary(api, NOW);
    expect(summary.total).toBe(12);
    expect(summary.businesses).toHaveLength(10);
  });

  it("has no ID answer without a business, and fails when a check cannot be read", async () => {
    vi.mocked(listRestoredOwnerPosts).mockResolvedValue([] as never);
    expect(await buildVerificationSummary(api, NOW)).toEqual({
      idReviewed: null,
      total: 0,
      businesses: [],
    });
    vi.mocked(listRestoredOwnerPosts).mockResolvedValue([post(1)] as never);
    vi.mocked(readMyBusinessChecks).mockRejectedValue(new Error("down"));
    await expect(buildVerificationSummary(api, NOW)).rejects.toThrow("down");
  });
});
