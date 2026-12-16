import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { NeedsAttention, verifyNudgeLabel } from "./needs-attention";

const base = {
  unreadLeadCount: 0,
  rejectedListingCount: 0,
  pendingModerationCount: 0,
  expiringListingCount: 0,
  expiringPromoCount: 0,
  verificationStatus: "verified" as const,
  stepsRemaining: 0,
};

describe("NeedsAttention", () => {
  it("renders nothing when there is nothing to do", () => {
    const { container } = render(<NeedsAttention {...base} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("points owners of businesses without stickers to verification", () => {
    render(<NeedsAttention {...base} unstickeredBusinessCount={1} />);
    expect(screen.getByRole("link", { name: /Verify your business/ })).toHaveAttribute(
      "href",
      "/dashboard/listings?area=MZANSI_BUSINESS"
    );
  });

  it("counts several businesses", () => {
    render(<NeedsAttention {...base} unstickeredBusinessCount={3} />);
    expect(screen.getByText("Verify 3 businesses")).toBeInTheDocument();
  });

  it("counts tourism venues apart from businesses, as the tiles do", () => {
    render(<NeedsAttention {...base} unstickeredBusinessCount={2} unstickeredTourismCount={5} />);
    expect(screen.getByText("Verify 2 businesses and 5 tourism venues")).toBeInTheDocument();
  });

  it("says posts, not listings, are expiring", () => {
    render(<NeedsAttention {...base} expiringListingCount={2} />);
    expect(screen.getByText("2 posts expiring soon")).toBeInTheDocument();
  });
});

describe("verifyNudgeLabel", () => {
  it("words every mix of businesses and venues", () => {
    expect(verifyNudgeLabel(0, 0)).toBeNull();
    expect(verifyNudgeLabel(1, 0)).toBe("Verify your business");
    expect(verifyNudgeLabel(0, 1)).toBe("Verify your tourism venue");
    expect(verifyNudgeLabel(0, 4)).toBe("Verify 4 tourism venues");
    expect(verifyNudgeLabel(1, 1)).toBe("Verify 1 business and 1 tourism venue");
  });
});
