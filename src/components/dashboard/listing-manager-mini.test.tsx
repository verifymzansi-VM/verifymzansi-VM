import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ListingManagerMini } from "@/components/dashboard/listing-manager-mini";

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

describe("ListingManagerMini", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Roadmap M2.8: views are not stored by the live backend, so no count is shown.
  it("shows the view count, zero included", () => {
    render(
      <ListingManagerMini
        posts={[
          {
            id: "listing-1",
            title: "Starter listing",
            status: "live",
            area: "MZANSI_MARKET",
            photos: [],
            view_count: 0,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ]}
      />
    );

    expect(screen.getByText("Starter listing")).toBeInTheDocument();
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.getByText("views")).toBeInTheDocument();
  });

  it("shows a countdown when a live post is close to expiry", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-15T10:00:00.000Z"));

    render(
      <ListingManagerMini
        posts={[
          {
            id: "listing-expiring",
            title: "Weekend special",
            status: "live",
            area: "MZANSI_MARKET",
            photos: [],
            view_count: 4,
            expires_at: "2026-05-15T12:00:00.000Z",
            created_at: "2026-05-14T10:00:00.000Z",
            updated_at: "2026-05-14T10:00:00.000Z",
          },
        ]}
      />
    );

    expect(screen.getByText("Expires 15 May 2026 (in 2 hours)")).toBeInTheDocument();
  });

  it("moves expired live posts into the expired tab before cleanup changes status", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-16T10:00:00.000Z"));

    render(
      <ListingManagerMini
        posts={[
          {
            id: "listing-expired",
            title: "Old listing",
            status: "live",
            area: "MZANSI_MARKET",
            photos: [],
            view_count: 1,
            expires_at: "2026-05-15T12:00:00.000Z",
            created_at: "2026-05-08T10:00:00.000Z",
            updated_at: "2026-05-08T10:00:00.000Z",
          },
        ]}
      />
    );

    expect(screen.getByRole("button", { name: "Live" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Expired\s*1/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Expired\s*1/ }));
    expect(screen.getByText("Old listing")).toBeInTheDocument();
    expect(screen.getAllByText("Expired").length).toBeGreaterThan(0);
  });

  it("links tourism venues to the business form and says when a live event ends", () => {
    render(
      <ListingManagerMini
        posts={[
          {
            id: "venue-1",
            title: "Beach Bar",
            status: "live",
            area: "PROMOTIONS_EVENTS",
            source: "business",
            created_at: "2026-12-01T10:00:00Z",
            expires_at: "2099-01-01T10:00:00Z",
          },
          {
            id: "event-1",
            title: "Day One Fest",
            status: "live",
            area: "PROMOTIONS_EVENTS",
            source: "promotion",
            liveEvent: true,
            created_at: "2026-12-01T10:00:00Z",
            expires_at: "2099-01-01T10:00:00Z",
            deletes_at: "2099-01-01T10:00:00Z",
          },
        ]}
      />
    );
    const editLinks = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(editLinks).toContain("/post/edit-business/venue-1");
    expect(editLinks).toContain("/post/edit-tourism/event-1");
    expect(screen.getByText(/Event ends/)).toBeInTheDocument();
    expect(screen.queryByText(/Will be deleted/)).not.toBeInTheDocument();
  });

  it("says so when only Market posts could be read", () => {
    render(
      <ListingManagerMini
        marketOnly
        posts={[
          {
            id: "listing-1",
            title: "Shoes",
            status: "live",
            created_at: "2026-12-01T10:00:00Z",
            expires_at: "2099-01-01T10:00:00Z",
          },
        ]}
      />
    );
    expect(screen.getByText(/Showing Mzansi Market posts only/)).toBeInTheDocument();
  });

  it("marks a rejected post replaced by a corrected copy as Replaced, with nothing to fix", () => {
    const now = new Date().toISOString();
    render(
      <ListingManagerMini
        posts={[
          { id: "old", title: "Day One Fest", status: "rejected", replaced: true, created_at: now },
          { id: "other", title: "Lamp", status: "rejected", created_at: now },
        ]}
      />
    );
    expect(screen.getByText("Replaced")).toBeInTheDocument();
    // Only the post still to fix has a Fix button.
    expect(screen.getAllByRole("link", { name: /Fix/ })).toHaveLength(1);
    // The Rejected filter counts only the post still to fix.
    expect(screen.getByRole("button", { name: /Rejected/ })).toHaveTextContent("Rejected1");
  });
});
