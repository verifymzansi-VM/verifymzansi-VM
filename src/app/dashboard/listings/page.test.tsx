import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import ListingsPage from "./page";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readRestoredPostManager } from "@/lib/foundation/post-manager";
import { readFoundationMySlotPackage } from "@/lib/foundation/billing-runtime";
import { readMyCopyDrafts } from "@/lib/foundation/post-copy";
// Not about view totals: no totals read (post-engagement.test.ts tests it).
vi.mock("@/lib/foundation/marketplace-server", () => ({
  restoredPostEngagement: async () => new Map(),
}));
vi.mock("@/lib/foundation/billing-runtime", () => ({ readFoundationMySlotPackage: vi.fn() }));
vi.mock("@/lib/foundation/post-copy", () => ({ readMyCopyDrafts: vi.fn() }));
vi.mock("@/components/listings/post-more-menu", () => ({
  PostMoreMenu: ({ title }: { title: string }) => (
    <button type="button">{`More actions for ${title}`}</button>
  ),
}));
vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerSession: vi.fn(),
  FoundationServerSessionError: class extends Error {},
}));
vi.mock("@/lib/foundation/post-manager", () => ({ readRestoredPostManager: vi.fn() }));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("next/image", () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    <div aria-label={alt} data-src={src} role="img" />
  ),
}));

vi.mock("@/components/ui/tabs", () => ({
  Tabs: ({ children, defaultValue }: React.PropsWithChildren<{ defaultValue?: string }>) => (
    <div data-default-tab={defaultValue}>{children}</div>
  ),
  TabsList: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  TabsTrigger: ({ children }: React.PropsWithChildren<{ value: string }>) => (
    <button type="button">{children}</button>
  ),
  TabsContent: ({ children }: React.PropsWithChildren<{ value: string }>) => <div>{children}</div>,
}));

vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({
    title,
    description,
    children,
  }: React.PropsWithChildren<{ title: string; description?: string }>) => (
    <div>
      <h1>{title}</h1>
      {description ? <p>{description}</p> : null}
      {children}
    </div>
  ),
}));

vi.mock("@/components/listings/resubmit-button", () => ({
  ResubmitButton: () => <button type="button">Resubmit</button>,
}));

vi.mock("@/components/listings/content-lifecycle-button", () => ({
  ContentLifecycleButton: ({ action }: { action: string }) => (
    <button type="button">{`lifecycle:${action}`}</button>
  ),
}));

vi.mock("@/components/listings/delete-post-button", () => ({
  DeletePostButton: () => <button type="button">Delete</button>,
}));

vi.mock("@/components/dashboard/area-filter", () => ({
  AreaFilter: () => <div data-testid="area-filter" />,
}));

vi.mock("@/components/ui/alert", () => ({
  Alert: ({ children }: React.PropsWithChildren) => <div role="alert">{children}</div>,
  AlertTitle: ({ children }: React.PropsWithChildren) => <strong>{children}</strong>,
  AlertDescription: ({ children }: React.PropsWithChildren) => <span>{children}</span>,
}));

const session = {
  user: { id: "native-owner" },
  account: { account_id: "native-owner" },
  api: { rpc: vi.fn() },
};

/** The owner's posts as the post manager reads them, one list per area. */
function postManager(listings: unknown[], businesses: unknown[] = [], promotions: unknown[] = []) {
  vi.mocked(readFoundationServerSession).mockResolvedValue(
    session as unknown as Awaited<ReturnType<typeof readFoundationServerSession>>
  );
  vi.mocked(readRestoredPostManager).mockResolvedValue({
    responses: [
      { data: listings, error: null },
      { data: businesses, error: null },
      { data: promotions, error: null },
    ],
    sponsoredIds: new Set(),
    slotUsage: [],
    planAdmins: [],
  } as unknown as Awaited<ReturnType<typeof readRestoredPostManager>>);
}

describe("Dashboard listings page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-05T00:00:00.000Z"));
    vi.mocked(readMyCopyDrafts).mockResolvedValue(new Map());
    vi.mocked(readFoundationMySlotPackage).mockResolvedValue({
      package: null,
    } as unknown as Awaited<ReturnType<typeof readFoundationMySlotPackage>>);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  const copyPosts = [
    {
      id: "listing-live",
      title: "Demo bakkie",
      status: "live",
      created_at: "2026-03-04T00:00:00Z",
      expires_at: "2026-04-04T00:00:00Z",
      area: "MZANSI_MARKET",
      photos: [],
      price_cents: 28990000,
      revision: 3,
    },
    {
      id: "listing-copy",
      title: "Demo bakkie",
      status: "draft",
      created_at: "2026-03-04T12:00:00Z",
      area: "MZANSI_MARKET",
      photos: [],
      price_cents: 28990000,
      revision: 1,
    },
    {
      id: "draft-not-a-copy",
      title: "Not a copy",
      status: "draft",
      created_at: "2026-03-04T12:00:00Z",
      area: "MZANSI_MARKET",
      photos: [],
      price_cents: 1000,
      revision: 1,
    },
  ];
  const packageState = (state: "active" | "ended" | null) =>
    vi.mocked(readFoundationMySlotPackage).mockResolvedValue({
      package: state ? { state } : null,
    } as unknown as Awaited<ReturnType<typeof readFoundationMySlotPackage>>);

  it("copy a post: More and Drafts while the package runs", async () => {
    packageState("active");
    vi.mocked(readMyCopyDrafts).mockResolvedValue(
      new Map([["listing-copy", "2026-03-18T12:00:00.000Z"]])
    );
    postManager(copyPosts);
    render(await ListingsPage({ searchParams: Promise.resolve({}) }));
    expect(
      screen.getByRole("button", { name: "More actions for Demo bakkie" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Drafts (2)" })).toBeInTheDocument();
    expect(document.querySelector('a[href="/post/create-listing?copy=listing-copy"]')).toBeTruthy();
    expect(screen.getByText(/deleted 14 days after your last change/)).toBeInTheDocument();
    expect(screen.getByText(/Will be deleted on 18 March 2026/)).toBeInTheDocument();
    // Every draft is listed (plan B4): a spreadsheet draft opens the edit form.
    expect(document.querySelector('a[href="/post/edit-listing/draft-not-a-copy"]')).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Select Not a copy" })).toBeInTheDocument();
    expect(readFoundationMySlotPackage).toHaveBeenCalledWith(session.api);
  });

  it("copy a post: no More without a running package", async () => {
    packageState("ended");
    postManager(copyPosts);
    render(await ListingsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByRole("button", { name: /More actions/ })).not.toBeInTheDocument();
    // Drafts are listed (plan B4: spreadsheet drafts).
    expect(screen.getByRole("button", { name: "Drafts (2)" })).toBeInTheDocument();
    expect(screen.queryByText("Live (1)")).toBeInTheDocument();
  });

  it("opens on In review with the new post marked after a submit", async () => {
    postManager([
      {
        id: "new-post",
        title: "Just submitted",
        status: "pending_review",
        created_at: "2026-03-04T00:00:00Z",
        area: "MZANSI_MARKET",
        photos: [],
        price_cents: 1000,
      },
    ]);
    render(await ListingsPage({ searchParams: Promise.resolve({ tab: "pending" }) }));
    expect(document.querySelector("[data-default-tab]")).toHaveAttribute(
      "data-default-tab",
      "pending"
    );
    expect(document.getElementById("post-new-post")?.className).toContain("target:");
  });

  it("loads the preserved post manager from the verified native owner", async () => {
    postManager([
      {
        id: "native-listing",
        title: "Native owner listing",
        status: "live",
        created_at: "2026-03-04T00:00:00Z",
        expires_at: "2026-04-04T00:00:00Z",
        area: "MZANSI_MARKET",
        photos: [],
        price_cents: 1000,
      },
    ]);
    render(await ListingsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("Native owner listing")).toBeInTheDocument();
    expect(readRestoredPostManager).toHaveBeenCalledWith(session.api, "native-owner");
  });

  it("aggregates mixed-area content and exposes rejected recovery actions", async () => {
    postManager(
      [
        {
          id: "listing-active",
          title: "City Hatchback",
          status: "active",
          price_cents: 12990000,
          category: "Cars",
          created_at: "2026-03-05T00:00:00.000Z",
          area: "MZANSI_MARKET",
          photos: ["https://example.com/car.jpg"],
          boost_until: null,
          featured_until: null,
          urgent_until: null,
          expires_at: "2026-03-07T00:00:00.000Z",
          status_reason: null,
        },
        {
          id: "listing-rejected",
          title: "Needs VIN photo",
          status: "rejected",
          price_cents: 9800000,
          category: "Cars",
          created_at: "2026-03-04T00:00:00.000Z",
          area: "MZANSI_MARKET",
          photos: [],
          boost_until: null,
          featured_until: null,
          urgent_until: null,
          expires_at: null,
          status_reason: "Add a clear VIN photo before resubmitting.",
        },
        {
          id: "listing-expired",
          title: "Old trailer",
          status: "expired",
          price_cents: 2500000,
          category: "Trailers",
          created_at: "2026-02-15T00:00:00.000Z",
          area: "MZANSI_MARKET",
          photos: [],
          boost_until: null,
          featured_until: null,
          urgent_until: null,
          expires_at: "2026-03-01T00:00:00.000Z",
          status_reason: null,
        },
      ],
      [
        {
          id: "business-pending",
          business_name: "Senzo Repairs",
          status: "pending_review",
          category: "Services",
          created_at: "2026-03-06T00:00:00.000Z",
          cover_photo: null,
          logo_url: null,
          gallery_photos: [],
          view_count: 18,
          boost_until: null,
          featured_until: null,
          status_reason: null,
        },
        {
          id: "business-rejected",
          business_name: "Township Tutors",
          status: "rejected",
          category: "Education",
          created_at: "2026-03-03T00:00:00.000Z",
          cover_photo: null,
          logo_url: null,
          gallery_photos: [],
          view_count: 0,
          boost_until: null,
          featured_until: null,
          status_reason: null,
        },
      ],
      [
        {
          id: "promo-active",
          title: "Nkambeni",
          status: "live",
          price_cents: null,
          category: "tourism_hospitality",
          created_at: "2026-03-01T00:00:00.000Z",
          published_at: "2026-03-01T00:00:00.000Z",
          photos: [],
          view_count: 8,
          boost_until: null,
          featured_until: null,
          urgent_until: null,
          expires_at: null,
          end_date: null,
          status_reason: null,
          promotion_type: "general",
        },
        {
          id: "promo-rejected",
          title: "Youth Market Day",
          status: "rejected",
          price_cents: null,
          category: "Events",
          created_at: "2026-03-02T00:00:00.000Z",
          photos: [],
          view_count: 14,
          boost_until: null,
          featured_until: null,
          status_reason: "Clarify the event venue before review.",
          promotion_type: "EVENT",
        },
      ]
    );

    render(await ListingsPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByRole("heading", { name: "My posts" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Live (2)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "In review (1)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rejected (3)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ended (1)" })).toBeInTheDocument();
    // Each post shows its view count.
    expect(screen.getByText("18")).toBeInTheDocument();
    expect(screen.getByText("Expires 07 Mar 2026 (in 2 days)")).toBeInTheDocument();
    expect(screen.getByText("Nkambeni")).toBeInTheDocument();
    expect(screen.getByText("Expires 08 Mar 2026 (in 3 days)")).toBeInTheDocument();

    expect(screen.getByText("Needs VIN photo")).toBeInTheDocument();
    expect(screen.getByText("Township Tutors")).toBeInTheDocument();
    expect(screen.getByText("Youth Market Day")).toBeInTheDocument();
    expect(screen.getByText(/Add a clear VIN photo before resubmitting\./i)).toBeInTheDocument();
    expect(screen.getByText(/Clarify the event venue before review\./i)).toBeInTheDocument();
    expect(
      screen.getByText("This item was rejected. No specific reason was provided.")
    ).toBeInTheDocument();

    expect(document.querySelector('a[href="/post/edit-listing/listing-rejected"]')).toBeTruthy();
    expect(document.querySelector('a[href="/post/edit-business/business-rejected"]')).toBeTruthy();
    expect(document.querySelector('a[href="/post/edit-tourism/promo-rejected"]')).toBeTruthy();
    // Pending posts have an owner preview instead of a dead public link.
    expect(document.querySelector('a[href="/post/edit-listing/listing-active"]')).toBeTruthy();
    expect(screen.getByText("Senzo Repairs")).toBeInTheDocument();
    expect(document.querySelector('a[href="/post/edit-business/business-pending"]')).toBeTruthy();
    expect(
      document.querySelector('a[href="/dashboard/listings/preview/business-pending"]')
    ).toBeTruthy();
    expect(document.querySelector('a[href="/mzansi-business/business-pending"]')).toBeNull();

    expect(screen.getAllByRole("button", { name: "Resubmit" })).toHaveLength(3);
    // A live Market item: the link says what the check gives, not a buyer's viewing.
    expect(screen.getByRole("link", { name: "Get Viewed badge" })).toBeInTheDocument();
    expect(screen.getAllByText(/Edit your content then resubmit for review/i)).toHaveLength(3);
  });

  it("names the section once, says when a live event ends, and marks a replaced rejected copy", async () => {
    postManager(
      [],
      [
        {
          id: "business-live",
          business_name: "Pontos",
          status: "live",
          created_at: "2026-03-01T00:00:00.000Z",
          area: "MZANSI_BUSINESS",
          expires_at: "2026-09-01T00:00:00.000Z",
        },
      ],
      [
        {
          id: "event-rejected",
          title: "Day One Fest 2027",
          status: "rejected",
          promotion_type: "event",
          created_at: "2026-03-01T00:00:00.000Z",
          end_date: "2026-04-01T00:00:00.000Z",
          deletes_at: "2026-04-01T00:00:00.000Z",
          status_reason: "Replaced by a corrected post.",
        },
        {
          id: "event-live",
          title: "Day One Fest 2027",
          status: "live",
          promotion_type: "event",
          created_at: "2026-03-02T00:00:00.000Z",
          end_date: "2026-04-01T00:00:00.000Z",
          deletes_at: "2026-04-01T00:00:00.000Z",
        },
      ]
    );
    render(await ListingsPage({ searchParams: Promise.resolve({}) }));
    // The section pill only: no second "Mzansi Business" line where a price goes.
    const business = document.getElementById("post-business-live")!;
    expect(business.textContent?.match(/Mzansi Business/g)).toHaveLength(1);
    // A live event shows when it ends, not that it "will be deleted".
    const live = document.getElementById("post-event-live")!;
    expect(live.textContent).toContain("Event ends");
    expect(live.textContent).not.toContain("Will be deleted");
    // The rejected copy that was posted again is marked, not hidden or deleted.
    expect(screen.getByText("Replaced")).toBeInTheDocument();
    expect(screen.getByText(/You posted a corrected copy/)).toBeInTheDocument();
    expect(screen.getByText(/Will be deleted on/)).toBeInTheDocument();
    // The replaced copy is kept for the record: it is not sent for review again.
    expect(screen.queryByRole("button", { name: "Resubmit" })).toBeNull();
    // A business card's badges link; Market items say what the check gives.
    expect(screen.getByRole("link", { name: "Get badges" })).toBeInTheDocument();
    expect(screen.queryByText("Book a viewing")).toBeNull();
  });
});
