import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { QueueClaimsProvider } from "@/components/admin/queue-claims";
import type { ModerationItem } from "./moderation-preview-panel";
import { SellerFacts } from "./seller-facts";

const item = {
  id: "listing-1",
  owner_id: "11111111-1111-4111-8111-111111111111",
  seller_facts: {
    joined_at: "2026-11-01T08:00:00+00:00",
    id_check: "accepted",
    live_posts: 3,
    rejections: 1,
    open_reports: 2,
    upheld_reports: 0,
    restrictions: 0,
    social_share: false,
  },
} as ModerationItem;
const show = (shown: ModerationItem, canFree: boolean) =>
  render(
    <QueueClaimsProvider claims={{}} mustClaim canFree={canFree}>
      <SellerFacts item={shown} />
    </QueueClaimsProvider>
  );

describe("SellerFacts", () => {
  it("shows the seller's history, the sharing answer and the account link", () => {
    show(item, true);
    expect(screen.getByText("ID checked")).toBeInTheDocument();
    expect(screen.getByText("2 open, 0 upheld")).toBeInTheDocument();
    expect(screen.getByText("Share on our social media").nextSibling).toHaveTextContent("No");
    expect(screen.getByRole("link", { name: /Open account/ })).toHaveAttribute(
      "href",
      `/admin/accounts?account=${item.owner_id}`
    );
  });

  it("gives moderators no account link, and shows nothing before the claim", () => {
    const { container, unmount } = show(item, false);
    expect(container.querySelector("a")).toBeNull();
    unmount();
    expect(show({ ...item, seller_facts: undefined }, true).container).toBeEmptyDOMElement();
  });
});
