import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaimBadge, QueueClaimBar, QueueClaimsProvider } from "./queue-claims";

const mockRefresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock("@/lib/utils/csrf-client", () => ({ withCsrfHeaders: (h?: HeadersInit) => h }));
vi.mock("@/lib/auth/staff-evidence-fetch", () => ({
  fetchStaffEvidence: (...args: Parameters<typeof fetch>) => fetch(...args),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ message: "You have 1 new item for 15 minutes." }),
    })
  );
});
afterEach(() => vi.useRealTimers());

describe("ClaimBadge", () => {
  it("counts down the minutes left on my claim and extends it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-16T10:00:00Z"));
    render(
      <QueueClaimsProvider
        claims={{
          "listing:post-1": { mine: true, holderName: "You", expiresAt: "2026-12-16T10:12:00Z" },
        }}
        mustClaim
        canFree={false}
      >
        <ClaimBadge type="listing" id="post-1" />
      </QueueClaimsProvider>
    );
    expect(screen.getByText("12 min left")).toBeInTheDocument();
    act(() => {
      vi.setSystemTime(new Date("2026-12-16T10:05:00Z"));
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByText("7 min left")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Extend" }));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string)).toEqual({
      action: "renew",
    });
  });
});

describe("QueueClaimBar", () => {
  it("drops the claim message once the claimed items are decided", async () => {
    const { rerender } = render(<QueueClaimBar queue="content" myClaims={0} canClaim />);
    fireEvent.click(screen.getByRole("button", { name: "Claim next 10" }));
    expect(await screen.findByText("You have 1 new item for 15 minutes.")).toBeInTheDocument();
    rerender(<QueueClaimBar queue="content" myClaims={1} canClaim />);
    expect(screen.getByText("You have 1 new item for 15 minutes.")).toBeInTheDocument();
    rerender(<QueueClaimBar queue="content" myClaims={0} canClaim />);
    expect(screen.queryByText("You have 1 new item for 15 minutes.")).toBeNull();
  });
});
