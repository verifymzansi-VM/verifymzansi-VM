import { describe, expect, it, vi } from "vitest";
import { loadLiveVideoPosts } from "./live-video-showcase";

const { mockLoadShowroomItems } = vi.hoisted(() => ({ mockLoadShowroomItems: vi.fn() }));

vi.mock("@/lib/showroom/feed", () => ({ loadShowroomItems: mockLoadShowroomItems }));

const item = (id: string, mediaKind: "video" | "image") => ({
  id,
  type: "listing" as const,
  href: `/listing/${id}`,
  title: id,
  mediaKind,
});

describe("loadLiveVideoPosts", () => {
  it("takes video posts only, alternating the three areas, without repeats", async () => {
    mockLoadShowroomItems.mockImplementation(async (surface: string) => {
      if (surface === "market")
        return [item("m1", "video"), item("m2", "image"), item("m3", "video")];
      if (surface === "business") return [item("b1", "video"), item("m1", "video")];
      return [item("t1", "image"), item("t2", "video")];
    });

    const posts = await loadLiveVideoPosts();

    expect(mockLoadShowroomItems.mock.calls.map(([surface]) => surface)).toEqual([
      "market",
      "business",
      "tourism",
    ]);
    expect(posts.map((post) => post.id)).toEqual(["m1", "b1", "t2", "m3"]);
  });

  it("returns nothing when no area has a video post", async () => {
    mockLoadShowroomItems.mockResolvedValue([item("x", "image")]);
    expect(await loadLiveVideoPosts()).toEqual([]);
  });
});
