import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { VerificationHub } from "./verification-hub";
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

function answer(body: unknown, statusCode = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: statusCode < 400, status: statusCode, json: async () => body }))
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("VerificationHub", () => {
  it("shows each badge once with its meaning, the ID row and each business's checks", async () => {
    const summary: VerificationSummary = {
      idReviewed: true,
      total: 12,
      businesses: [
        {
          id: "b1",
          name: "Example Kitchen",
          public: false,
          cipc: status({ state: "needs_you" }),
          seen: status({ state: "not_approved", reason: "We couldn't confirm the business." }),
        },
      ],
    };
    answer(summary);
    render(<VerificationHub idState="done" collapsed={false} />);

    expect(await screen.findByText("Example Kitchen")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your badges" })).toBeInTheDocument();
    expect(
      screen.getByText("We reviewed the phone, ID and selfie of the person behind the profile.")
    ).toBeInTheDocument();
    expect(screen.getByText("Not public yet")).toBeInTheDocument();
    // Text chips, never colour alone.
    // On the strip and on the business row.
    expect(screen.getAllByText("Needs you")).toHaveLength(2);
    expect(screen.getByText("Not approved")).toBeInTheDocument();
    expect(screen.getByText("We couldn't confirm the business.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reply: CIPC registered" })).toHaveAttribute(
      "href",
      "/dashboard/businesses/b1/verification"
    );
    expect(screen.getByRole("link", { name: "Apply: Seen by VerifyMzansi" })).toBeInTheDocument();
    expect(screen.getByText(/Showing 1 of 12/)).toBeInTheDocument();
  });

  it("offers a business profile when there is none", async () => {
    answer({ idReviewed: null, total: 0, businesses: [] });
    render(<VerificationHub idState="not_started" collapsed={false} />);
    expect(await screen.findByText("CIPC and Seen badges are for businesses")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create a business profile" })).toHaveAttribute(
      "href",
      "/post/create-business"
    );
  });

  it("locks business checks until the ID is reviewed", async () => {
    answer({
      idReviewed: false,
      total: 1,
      businesses: [
        {
          id: "b1",
          name: "Example Kitchen",
          public: true,
          cipc: status({ state: "locked" }),
          seen: status({ state: "locked" }),
        },
      ],
    });
    render(<VerificationHub idState="in_review" collapsed={false} />);
    expect(await screen.findByText("Available once your ID is reviewed.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /CIPC registered/ })).not.toBeInTheDocument();
    expect(screen.getAllByText("In review").length).toBeGreaterThan(0);
  });

  it("says plainly when the account can't apply or the checks can't be read", async () => {
    answer({ error: "Your account can't apply for badges right now." }, 403);
    const { unmount } = render(<VerificationHub idState="done" collapsed={false} />);
    expect(
      await screen.findByText(/Your account can't apply for badges right now\./)
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Contact support" })).toBeInTheDocument();
    unmount();

    answer({ error: "Business checks could not be loaded" }, 503);
    render(<VerificationHub idState="done" collapsed={false} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Business checks could not be loaded"
    );
  });

  it("folds to one line while a wizard step is open", async () => {
    answer({ idReviewed: null, total: 0, businesses: [] });
    render(<VerificationHub idState="not_started" collapsed />);
    expect(screen.getByText(/0 of 3 earned/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Your badges" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Show all/ }));
    expect(screen.getByRole("heading", { name: "Your badges" })).toBeInTheDocument();
    expect(await screen.findByText("CIPC and Seen badges are for businesses")).toBeInTheDocument();
  });
});
