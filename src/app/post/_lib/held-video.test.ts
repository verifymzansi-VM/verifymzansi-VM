import { describe, expect, it } from "vitest";
import { heldVideoUrl } from "@/lib/foundation/held-videos";
import { foundationMediaUrl } from "@/lib/foundation/public-media-url";
import { heldVideoStatus, isHeldVideoUrl, savedVideoUrl } from "./held-video";

const post = "11111111-2222-4333-8444-555555555555";
const key = "media/0b2c3d4e-5f60-4718-9a2b-3c4d5e6f7a8b";

describe("held video addresses on the edit forms", () => {
  it("recognises the signed-in address and saves the stored one", () => {
    const held = heldVideoUrl(post, key);
    expect(isHeldVideoUrl(held)).toBe(true);
    expect(savedVideoUrl(held)).toBe(foundationMediaUrl(key));
  });

  it("leaves other addresses alone", () => {
    const stored = foundationMediaUrl(key)!;
    expect(isHeldVideoUrl(stored)).toBe(false);
    expect(isHeldVideoUrl(undefined)).toBe(false);
    expect(savedVideoUrl(stored)).toBe(stored);
    expect(savedVideoUrl("")).toBe("");
    expect(savedVideoUrl(`/api/media/held/${post}/not-a-key`)).toBe(
      `/api/media/held/${post}/not-a-key`
    );
  });

  it("reads only the two video states", () => {
    expect(heldVideoStatus("processing")).toBe("processing");
    expect(heldVideoStatus("failed")).toBe("failed");
    expect(heldVideoStatus(undefined)).toBeNull();
    expect(heldVideoStatus("ready")).toBeNull();
  });
});
