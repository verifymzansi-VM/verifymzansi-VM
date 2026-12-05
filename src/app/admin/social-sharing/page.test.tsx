import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { staffGuard } from "@/test/staff-guard";
import { FoundationStaffCommandError } from "@/lib/foundation/staff-command";
import SocialSharingPage from "./page";

const { readShareablePosts, redirectMock } = vi.hoisted(() => ({
  readShareablePosts: vi.fn(),
  redirectMock: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));

vi.mock(
  "@/lib/auth/require-staff",
  async () => (await import("@/test/staff-guard")).staffGuardModule
);
vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerSession: vi.fn(async () => ({ api: { rpc: vi.fn() } })),
}));
vi.mock("@/lib/foundation/social-share-staff", () => ({ readShareablePosts }));
vi.mock("next/navigation", () => ({ redirect: redirectMock }));
vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({ title, description }: { title: string; description: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      <p>{description}</p>
    </header>
  ),
}));

const live = "11111111-1111-4111-8111-111111111111",
  gone = "33333333-3333-4333-8333-333333333333";

describe("SocialSharingPage", () => {
  beforeEach(() => {
    staffGuard.reset();
    vi.clearAllMocks();
    readShareablePosts.mockResolvedValue({
      shareable: [],
      withdrawnRecently: [],
      truncated: false,
    });
  });

  it("needs social:share (admins only)", async () => {
    render(await SocialSharingPage());
    expect(staffGuard.requireStaff).toHaveBeenCalledWith("social:share");
    expect(screen.getByRole("heading", { level: 1, name: "Social sharing" })).toBeVisible();
    expect(screen.getByText("Nothing to take down.")).toBeVisible();
    expect(screen.getByText("No posts may be shared right now.")).toBeVisible();
  });

  it("lists posts to take down first, then posts that may be shared, linking each post", async () => {
    readShareablePosts.mockResolvedValue({
      shareable: [
        {
          postId: live,
          area: "business",
          title: "Nomsa Fashion",
          publicPath: `/mzansi-business/${live}`,
          sharedSince: "2026-12-06T08:00:00+00:00",
        },
      ],
      withdrawnRecently: [
        {
          postId: gone,
          area: null,
          title: null,
          publicPath: null,
          sharedSince: "2026-12-06T08:00:00+00:00",
          withdrawnAt: "2026-12-07T08:00:00+00:00",
        },
      ],
      truncated: false,
    });
    render(await SocialSharingPage());
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["Take down", "May be shared"]);

    const share = screen.getByRole("region", { name: "May be shared" });
    const link = within(share).getByRole("link", { name: "Nomsa Fashion (opens in a new tab)" });
    expect(link).toHaveAttribute("href", `/mzansi-business/${live}`);
    expect(link).toHaveAttribute("target", "_blank");
    expect(within(share).getByText("Mzansi Business")).toBeVisible();

    const takeDown = screen.getByRole("region", { name: "Take down" });
    expect(within(takeDown).queryByRole("link")).toBeNull();
    expect(within(takeDown).getByText(`The post is gone. Reference ${gone}`)).toBeVisible();
  });

  it("says when a list reached its limit", async () => {
    readShareablePosts.mockResolvedValue({ shareable: [], withdrawnRecently: [], truncated: true });
    render(await SocialSharingPage());
    expect(screen.getByText(/Showing the newest 500/)).toBeVisible();
  });

  it("sends staff to verify their authenticator again, then back here", async () => {
    readShareablePosts.mockRejectedValue(
      new FoundationStaffCommandError(403, "Verify again", true)
    );
    await expect(SocialSharingPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirectMock).toHaveBeenCalledWith("/staff/two-step?next=%2Fadmin%2Fsocial-sharing");
  });

  it("does not claim an empty list when the read fails", async () => {
    readShareablePosts.mockRejectedValue(new Error("down"));
    render(await SocialSharingPage());
    expect(screen.getByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByText("No posts may be shared right now.")).toBeNull();
  });
});
