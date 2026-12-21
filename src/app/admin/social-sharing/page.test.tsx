import { render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { staffGuard } from "@/test/staff-guard";
import { FoundationStaffCommandError } from "@/lib/foundation/staff-command";
import SocialSharingPage from "./page";

const { readShareablePosts, readSocialSharePostings, readSocialShareKit, redirectMock } =
  vi.hoisted(() => ({
    readShareablePosts: vi.fn(),
    readSocialSharePostings: vi.fn(),
    readSocialShareKit: vi.fn(),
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
vi.mock("@/lib/foundation/server-public", () => ({ foundationServerPublicApi: () => ({}) }));
vi.mock("@/lib/foundation/social-share-staff", () => ({ readShareablePosts }));
vi.mock("@/lib/foundation/social-share-postings", () => ({ readSocialSharePostings }));
vi.mock("@/lib/foundation/social-share-kit", () => ({ readSocialShareKit }));
vi.mock("next/navigation", () => ({
  redirect: redirectMock,
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));
vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({ title, description }: { title: string; description: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      <p>{description}</p>
    </header>
  ),
}));

const live = "11111111-1111-4111-8111-111111111111",
  other = "22222222-2222-4222-8222-222222222222",
  gone = "33333333-3333-4333-8333-333333333333",
  deleted = "44444444-4444-4444-8444-444444444444";
const shareable = (postId: string, title: string) => ({
  postId,
  area: "tourism_events" as const,
  title,
  publicPath: `/tourism-events/${postId}`,
  sharedSince: "2026-12-06T08:00:00+00:00",
});
const mark = (postId: string, platform: string, extra: Record<string, unknown> = {}) => ({
  postId,
  platform,
  postedAt: "2026-12-06T08:00:00+00:00",
  postedByMe: false,
  postedByName: "Thabo M.",
  area: "tourism_events",
  title: "Ridges Village - cabin stay",
  publicPath: `/tourism-events/${postId}`,
  shareable: true,
  ...extra,
});
const kit = {
  title: "Ridges Village - cabin stay",
  city: "Richards Bay",
  price: "From R850 per night",
  photos: [
    {
      kind: "photo",
      position: 1,
      href: "/api/media/serve/media/00000001-0000-4000-8000-000000000000",
      objectKey: "media/00000001-0000-4000-8000-000000000000",
      downloadHref: `/api/admin/social-sharing/download?post=${live}&file=media/00000001-0000-4000-8000-000000000000`,
      downloadName: "ridges-village-cabin-stay-photo-1",
      width: 1080,
      height: 1350,
    },
  ],
  videos: [
    {
      kind: "video",
      position: 1,
      href: "/api/media/serve/media/00000002-0000-4000-8000-000000000000",
      objectKey: "media/00000002-0000-4000-8000-000000000000",
      downloadHref: `/api/admin/social-sharing/download?post=${live}&file=media/00000002-0000-4000-8000-000000000000`,
      downloadName: "ridges-village-cabin-stay-video-1",
      width: null,
      height: null,
    },
  ],
};

const noParams = { searchParams: Promise.resolve({}) };

describe("SocialSharingPage", () => {
  afterEach(() => vi.useRealTimers());
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-06T08:00:00Z"));
    staffGuard.reset();
    vi.clearAllMocks();
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
    readShareablePosts.mockResolvedValue({
      shareable: [],
      withdrawnRecently: [],
      truncated: false,
    });
    readSocialSharePostings.mockResolvedValue({ items: [], truncated: false });
    readSocialShareKit.mockResolvedValue(kit);
  });

  it("needs social:share (admins only)", async () => {
    render(await SocialSharingPage(noParams));
    expect(staffGuard.requireStaff).toHaveBeenCalledWith("social:share");
    expect(screen.getByRole("heading", { level: 1, name: "Social sharing" })).toBeVisible();
    expect(screen.getByText("Nothing to take down.")).toBeVisible();
    expect(screen.getByText("No posts may be shared right now.")).toBeVisible();
    expect(readSocialShareKit).not.toHaveBeenCalled();
  });

  it("gives each shareable post a card: downloads, caption, links and where it was posted", async () => {
    readShareablePosts.mockResolvedValue({
      shareable: [shareable(live, "Ridges Village - cabin stay")],
      withdrawnRecently: [],
      truncated: false,
    });
    readSocialSharePostings.mockResolvedValue({
      items: [mark(live, "facebook")],
      truncated: false,
    });
    render(await SocialSharingPage(noParams));
    const share = screen.getByRole("region", { name: "May be shared" });
    const title = "Ridges Village - cabin stay";
    expect(
      within(share).getByRole("link", { name: `${title} (opens in a new tab)` })
    ).toHaveAttribute("href", `/tourism-events/${live}`);

    // Photos and videos, downloaded from this site; the video waits for the FPB.
    const photo = within(share).getByRole("link", { name: `Download photo 1 of ${title}` });
    expect(photo).toHaveAttribute("href", kit.photos[0].downloadHref);
    expect(photo).toHaveAttribute("download");
    expect(
      within(share).getByRole("link", { name: `Download video 1 of ${title}` })
    ).toHaveAttribute("href", kit.videos[0].downloadHref);
    expect(
      within(share).getByText(
        "Before posting, check every photo and video frame for phone numbers, ID documents, number plates and addresses."
      )
    ).toBeVisible();
    expect(within(share).getByAltText(`Photo 1 of ${title}`)).toBeVisible();
    expect(
      within(share).getByText(
        "Post videos only once the Film and Publication Board registration is in place."
      )
    ).toBeVisible();

    // The caption, with the Facebook link by default.
    expect(within(share).getByLabelText(`Caption for ${title}`)).toHaveValue(
      `${title} · Tourism & Events · Richards Bay · From R850 per night (price as at 6 Dec 2026). Listed on VerifyMzansi: https://verifymzansi.com/tourism-events/${live}?utm_source=facebook&utm_medium=social&utm_campaign=customer-post`
    );
    for (const platform of ["Facebook", "Instagram", "TikTok", "YouTube"])
      expect(
        within(share).getByRole("button", { name: `Copy ${platform} link for ${title}` })
      ).toBeVisible();

    // Posted on Facebook; the other three can be marked.
    expect(
      within(share).getAllByText("Posted on Facebook, Sun 6 Dec 2026, by Thabo M.")
    ).not.toHaveLength(0);
    expect(
      within(share).getByRole("button", { name: `Removed from Facebook: ${title}` })
    ).toBeVisible();
    for (const platform of ["Instagram", "TikTok", "YouTube"])
      expect(
        within(share).getByRole("button", { name: `Mark as posted on ${platform}: ${title}` })
      ).toBeVisible();
    expect(screen.queryByText(/Thando|\+27/)).toBeNull();
  });

  it("still offers links and buttons when a post's details cannot be read", async () => {
    readShareablePosts.mockResolvedValue({
      shareable: [shareable(live, "Jazz on the lawn")],
      withdrawnRecently: [],
      truncated: false,
    });
    readSocialShareKit.mockRejectedValue(new Error("down"));
    render(await SocialSharingPage(noParams));
    expect(screen.getByText(/Photos, videos and the caption could not be loaded/)).toBeVisible();
    expect(screen.getByText("Not posted on our accounts yet.")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Copy Facebook link for Jazz on the lawn" })
    ).toBeVisible();
  });

  it("keeps the poster's title as posted and asks staff to check a word we never use", async () => {
    readShareablePosts.mockResolvedValue({
      shareable: [shareable(live, "Trusted plumber")],
      withdrawnRecently: [],
      truncated: false,
    });
    readSocialShareKit.mockResolvedValue({ ...kit, title: "Trusted plumber", videos: [] });
    render(await SocialSharingPage(noParams));
    expect(
      (screen.getByLabelText("Caption for Trusted plumber") as HTMLTextAreaElement).value
    ).toMatch(/^Trusted plumber · Tourism & Events/);
    expect(
      screen.getByText(
        "This title uses 'trusted'. We never call a business or post trusted ourselves: check the caption reads as the poster's words, or write your own."
      )
    ).toBeVisible();
    expect(
      screen.queryByText(
        "Post videos only once the Film and Publication Board registration is in place."
      )
    ).toBeNull();
  });

  it("lists posts to take down with the accounts they are still on", async () => {
    readShareablePosts.mockResolvedValue({
      shareable: [],
      withdrawnRecently: [
        {
          postId: gone,
          area: null,
          title: null,
          publicPath: null,
          sharedSince: "2026-12-06T08:00:00+00:00",
          withdrawnAt: "2026-12-07T08:00:00+00:00",
        },
        {
          postId: other,
          area: "market",
          title: "Bicycle",
          publicPath: `/listing/${other}`,
          sharedSince: "2026-12-06T08:00:00+00:00",
          withdrawnAt: "2026-12-07T08:00:00+00:00",
        },
      ],
      truncated: false,
    });
    readSocialSharePostings.mockResolvedValue({
      items: [
        mark(gone, "instagram", { title: null, publicPath: null, area: null, shareable: false }),
        mark(gone, "tiktok", { title: null, publicPath: null, area: null, shareable: false }),
        mark(deleted, "youtube", {
          title: null,
          publicPath: null,
          area: null,
          shareable: false,
          postedByMe: true,
        }),
      ],
      truncated: false,
    });
    render(await SocialSharingPage(noParams));
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["Take down", "May be shared"]);
    const takeDown = screen.getByRole("region", { name: "Take down" });
    expect(within(takeDown).getByText(`The post is gone. Reference ${gone}`)).toBeVisible();
    expect(
      within(takeDown).getByText("Posted on Instagram, Sun 6 Dec 2026, by Thabo M.")
    ).toBeVisible();
    expect(
      within(takeDown).getByText("Posted on TikTok, Sun 6 Dec 2026, by Thabo M.")
    ).toBeVisible();
    // A deleted post's buttons are named by its reference.
    expect(
      within(takeDown).getByRole("button", {
        name: `Removed from Instagram: Deleted post ${gone}`,
      })
    ).toBeVisible();
    expect(
      within(takeDown).getByRole("button", {
        name: `Removed from YouTube: Deleted post ${deleted}`,
      })
    ).toBeVisible();
    expect(screen.queryByText("Nothing to take down.")).toBeNull();
    for (const header of within(takeDown).getAllByRole("columnheader"))
      expect(header).toHaveAttribute("scope", "col");
    expect(within(takeDown).queryByRole("button", { name: /Facebook/ })).toBeNull();
    expect(within(takeDown).getByText("Not posted on our accounts")).toBeVisible();

    // A post still marked that may no longer be shared for another reason.
    expect(within(takeDown).getByRole("heading", { name: "Still on our accounts" })).toBeVisible();
    expect(within(takeDown).getByText(`The post is gone. Reference ${deleted}`)).toBeVisible();
    expect(within(takeDown).getByText("Posted on YouTube, Sun 6 Dec 2026, by you")).toBeVisible();
  });

  it("never links to a post that is no longer public, and says when only older shares are left", async () => {
    readSocialSharePostings.mockResolvedValue({
      items: [mark(other, "facebook", { title: "Bicycle", publicPath: null, shareable: false })],
      truncated: false,
    });
    render(await SocialSharingPage(noParams));
    const takeDown = screen.getByRole("region", { name: "Take down" });
    expect(within(takeDown).queryByRole("link")).toBeNull();
    expect(
      within(takeDown).getByText(`The post is no longer public. Reference ${other}`)
    ).toBeVisible();
    expect(within(takeDown).getByText(/deleted, hidden, ended or expired/)).toBeVisible();
    expect(
      within(takeDown).getByText("No poster changed their answer to no in the last 30 days.")
    ).toBeVisible();
    expect(screen.queryByText("Nothing to take down.")).toBeNull();
  });

  it("takes from the client module only components (server pages cannot call its functions)", () => {
    const source = readFileSync("src/app/admin/social-sharing/page.tsx", "utf8");
    const names = source
      .match(/import \{([^}]*)\} from "\.\/social-sharing-client"/)![1]
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(/^[A-Z]/);
  });

  it("shows 12 cards a page", async () => {
    readShareablePosts.mockResolvedValue({
      shareable: Array.from({ length: 13 }, (_, i) =>
        shareable(`${String(i).padStart(8, "0")}-1111-4111-8111-111111111111`, `Post ${i + 1}`)
      ),
      withdrawnRecently: [],
      truncated: false,
    });
    render(await SocialSharingPage({ searchParams: Promise.resolve({ page: "2" }) }));
    expect(readSocialShareKit).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Page 2 of 2")).toBeVisible();
    expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      "/admin/social-sharing?page=1"
    );
    expect(screen.getByRole("link", { name: "Post 13 (opens in a new tab)" })).toBeVisible();
  });

  it("says when a list reached its limit", async () => {
    readShareablePosts.mockResolvedValue({ shareable: [], withdrawnRecently: [], truncated: true });
    readSocialSharePostings.mockResolvedValue({ items: [], truncated: true });
    render(await SocialSharingPage(noParams));
    expect(screen.getByText(/Showing the newest 500/)).toBeVisible();
    expect(screen.getByText(/every share to take down first/)).toBeVisible();
  });

  it("sends staff to verify their authenticator again, then back here", async () => {
    readShareablePosts.mockRejectedValue(
      new FoundationStaffCommandError(403, "Verify again", true)
    );
    await expect(SocialSharingPage(noParams)).rejects.toThrow("NEXT_REDIRECT");
    expect(redirectMock).toHaveBeenCalledWith("/staff/two-step?next=%2Fadmin%2Fsocial-sharing");
  });

  it("does not claim an empty list when a read fails", async () => {
    readSocialSharePostings.mockRejectedValue(new Error("down"));
    render(await SocialSharingPage(noParams));
    expect(screen.getByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByText("No posts may be shared right now.")).toBeNull();
  });
});
