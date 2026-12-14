import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { YourPatches } from "./your-patches";
import type { CheckStatus, VerificationSummary } from "@/lib/business-verification/check-status";

const status = (over: Partial<CheckStatus>): CheckStatus => ({
  state: "not_started",
  earned: false,
  checkedAt: null,
  expiresAt: null,
  renewSoon: false,
  linked: false,
  method: null,
  scheduledFor: null,
  submittedAt: null,
  workEmail: false,
  reason: null,
  note: null,
  ...over,
});
const business = (n: number, cipc: Partial<CheckStatus>, seen: Partial<CheckStatus>) => ({
  id: `b${n}`,
  name: `Business ${n}`,
  public: true,
  cipc: status(cipc),
  seen: status(seen),
});

describe("YourPatches", () => {
  it("says per business where each badge stands and links to the hub", () => {
    const summary: VerificationSummary = {
      idReviewed: true,
      total: 2,
      businesses: [
        business(1, { state: "done", earned: true }, { state: "in_review" }),
        business(2, { state: "not_started" }, { state: "not_started" }),
      ],
    };
    render(<YourPatches summary={summary} idReviewed />);

    expect(screen.getByRole("heading", { name: "Your badges" })).toBeInTheDocument();
    // One business is not the same as all of them.
    expect(
      screen.getByRole("link", { name: "Earned on 1 of 2: CIPC registered badge" })
    ).toHaveAttribute("href", "/verification");
    expect(
      screen.getByRole("link", { name: "In review: Viewed by VerifyMzansi badge" })
    ).toHaveAttribute("href", "/verification");
    expect(screen.getAllByText("Earned")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "See all checks" })).toHaveAttribute(
      "href",
      "/verification"
    );
  });

  it("shows the ID badge from the given source and asks for what needs the owner", () => {
    const summary: VerificationSummary = {
      idReviewed: false,
      total: 1,
      businesses: [business(1, { state: "needs_you" }, { state: "locked" })],
    };
    render(<YourPatches summary={summary} idReviewed={false} />);
    expect(screen.getByRole("link", { name: "Get it: ID reviewed badge" })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Needs you: CIPC registered badge" })
    ).toBeInTheDocument();
  });
});
