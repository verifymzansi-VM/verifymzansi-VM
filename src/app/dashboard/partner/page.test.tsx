import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PartnerDashboardPage from "./page";

const { readFoundationPartnerDashboard } = vi.hoisted(() => ({
  readFoundationPartnerDashboard: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerSession: vi.fn(async () => ({ api: { rpc: vi.fn() } })),
}));
vi.mock("@/lib/foundation/partners", () => ({ readFoundationPartnerDashboard }));

// The partner summary as api.my_partner_dashboard returns it.
const SUMMARY = {
  code: "THANDO1",
  status: "active",
  rate_bps: 2000,
  referrals: 7,
  paying_referrals: 3,
  totals: { pending: "12000", approved: "4500", paid: "30000", reversed: "1000" },
  recent: [
    {
      id: "8b0b6c8e-4f5c-4bb5-9a59-2b0a7d6f0001",
      amount_cents: "12000",
      base_cents: "60000",
      status: "pending",
      created_at: new Date().toISOString(),
      eligible_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      paid_at: null,
    },
  ],
  agreement_version: "partner-agreement-v1",
  agreement_accepted_at: "2026-11-01T08:00:00.000Z",
  due_cents: "4500",
  clawback_cents: "0",
  payouts: [
    {
      id: "8b0b6c8e-4f5c-4bb5-9a59-2b0a7d6f0002",
      created_at: "2026-11-05T08:00:00.000Z",
      reference: "EFT VM-PART-0001",
      amount_cents: "30000",
    },
  ],
};

async function renderPage() {
  return render(await PartnerDashboardPage());
}

beforeEach(() => {
  readFoundationPartnerDashboard.mockReset();
  readFoundationPartnerDashboard.mockResolvedValue(SUMMARY);
});

describe("partner page", () => {
  it("shows the partner's sections, figures and payouts from the partner summary", async () => {
    await renderPage();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Share",
      "Progress",
      "Money",
      "Help",
      "Payouts",
      "Recent commission",
    ]);
    expect(screen.getByText("https://verifymzansi.com/?ref=THANDO1")).toBeInTheDocument();
    expect(screen.getByText(/EFT VM-PART-0001/)).toBeInTheDocument();
    expect(screen.getByText("Paid monthly from R100.")).toBeInTheDocument();
  });

  it("asks a partner who has not accepted the agreement to accept it", async () => {
    readFoundationPartnerDashboard.mockResolvedValue({
      ...SUMMARY,
      status: "pending",
      agreement_version: null,
      agreement_accepted_at: null,
    });
    await renderPage();
    expect(screen.getByRole("heading", { name: "Partner agreement" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "I accept" })).toBeInTheDocument();
  });

  it("tells someone who is not a partner where to read more and ask", async () => {
    readFoundationPartnerDashboard.mockResolvedValue(null);
    await renderPage();
    expect(screen.getByText(/You are not a VerifyMzansi partner yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Partner guide" })).toHaveAttribute(
      "href",
      "/partner-programme"
    );
  });

  it("shows no customer names", async () => {
    await renderPage();
    expect(screen.queryByRole("heading", { name: "Customers" })).not.toBeInTheDocument();
  });
});
