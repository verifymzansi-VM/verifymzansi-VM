import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({ erasure: vi.fn(), credit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerSession: async () => ({ api: {} }),
}));
vi.mock("@/lib/foundation/account-closure", () => ({
  readStaffErasure: reads.erasure,
  readClosureCredit: reads.credit,
}));
vi.mock("./deletion-actions", () => ({
  DeletionActions: (props: { canErase: boolean; canDecide: boolean }) => (
    <p>
      erase {String(props.canErase)} · decide {String(props.canDecide)}
    </p>
  ),
}));

import { DeletionCard, HOLD_WORDS, erasureLine } from "./deletion-card";

const requestId = "22222222-2222-4222-8222-222222222222";
const closedCredit = {
  request_id: requestId,
  closed: true,
  closed_at: "2026-12-01T08:00:00+00:00",
  erase_after: "2026-12-31T08:00:00+00:00",
  erased_at: null,
  notice_ends_on: "2026-12-31",
  paid_until: "2027-05-20T08:00:00+00:00",
  credit_required: true,
  lines: [
    {
      payment_id: requestId,
      line_id: requestId,
      plan: "Individual 180",
      starts_at: "2026-11-21T08:00:00+00:00",
      ends_at: "2027-05-20T08:00:00+00:00",
      unused_days: 139,
      daily_cents: 230,
      credit_cents: 31970,
      fee_cents: 5000,
      left_cents: 41400,
    },
  ],
  suggested_cents: 26970,
  refunds: [],
  decision: null,
};

describe("DeletionCard", () => {
  it("words every erasure hold, the credit hold included", () => {
    expect(HOLD_WORDS.credit_pending).toBe("a closure credit decision");
    expect(
      erasureLine({ request_id: requestId, status: "held", held_by: "credit_pending" })
    ).toContain("the erasure waits for a closure credit decision");
    expect(erasureLine({ request_id: requestId, status: "not_ordered" })).toContain(
      "The account is open"
    );
  });

  it("shows the paid time, the suggested credit and that the erasure waits", async () => {
    reads.erasure.mockResolvedValue({
      request_id: requestId,
      status: "scheduled",
      closed_at: closedCredit.closed_at,
      erase_after: closedCredit.erase_after,
    });
    reads.credit.mockResolvedValue(closedCredit);
    render(await DeletionCard({ requestId, revision: 3, canErase: true }));
    expect(screen.getByText(/139 unused days/)).toBeInTheDocument();
    expect(screen.getByText(/Suggested credit/)).toBeInTheDocument();
    expect(screen.getByText(/The erasure waits until the credit is recorded/)).toBeInTheDocument();
    expect(screen.getByText("erase false · decide true")).toBeInTheDocument();
  });

  it("offers Erase account for an open account, and says who records the credit", async () => {
    reads.erasure.mockResolvedValue({ request_id: requestId, status: "not_ordered" });
    reads.credit.mockResolvedValue(null);
    render(await DeletionCard({ requestId, revision: 3, canErase: true }));
    expect(screen.getByText("erase true · decide false")).toBeInTheDocument();
    expect(screen.getByText(/An administrator records the closure credit/)).toBeInTheDocument();
  });

  it("says when a read failed instead of showing nothing due", async () => {
    reads.erasure.mockRejectedValue(new Error("down"));
    reads.credit.mockRejectedValue(new Error("down"));
    render(await DeletionCard({ requestId, revision: 3, canErase: false }));
    expect(screen.getByText("Where the account stands could not be loaded.")).toBeInTheDocument();
    expect(screen.getByText("The paid time could not be loaded.")).toBeInTheDocument();
  });
});
