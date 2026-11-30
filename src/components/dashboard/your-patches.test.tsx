import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { YourPatches } from "./your-patches";
import { readMyBusinessChecks } from "@/lib/foundation/business-seen";
import { listRestoredOwnerPosts } from "@/lib/foundation/restored-owner-posts";

vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerSession: vi.fn(async () => ({ api: {} })),
}));
vi.mock("@/lib/foundation/restored-owner-posts", () => ({ listRestoredOwnerPosts: vi.fn() }));
vi.mock("@/lib/foundation/business-seen", () => ({ readMyBusinessChecks: vi.fn() }));

const BUSINESS = "11111111-1111-4111-8111-111111111111";

describe("YourPatches", () => {
  beforeEach(() => {
    vi.mocked(listRestoredOwnerPosts).mockResolvedValue([{ id: BUSINESS }] as never);
  });

  it("shows earned patches and links the others to the business's verification page", async () => {
    vi.mocked(readMyBusinessChecks).mockResolvedValue({
      stickers: { idReviewed: true, cipc: { verifiedAt: "2026-11-01" }, seen: null },
    } as never);
    render(await YourPatches({ idReviewed: false }));

    expect(screen.getByRole("heading", { name: "Your patches" })).toBeInTheDocument();
    expect(screen.getAllByText("Earned")).toHaveLength(2);
    expect(
      screen.getByRole("link", { name: "Get it: Seen by VerifyMzansi patch" })
    ).toHaveAttribute("href", `/dashboard/businesses/${BUSINESS}/verification`);
  });

  it("renders nothing when the checks cannot be read", async () => {
    vi.mocked(readMyBusinessChecks).mockRejectedValue(new Error("down"));
    expect(await YourPatches({ idReviewed: true })).toBeNull();
  });
});
