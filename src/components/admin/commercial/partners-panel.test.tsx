import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PartnersPanel, type AdminPartner } from "./partners-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const PARTNER: AdminPartner = {
  id: "8b0b6c8e-4f5c-4bb5-9a59-2b0a7d6f0001",
  user_id: "8b0b6c8e-4f5c-4bb5-9a59-2b0a7d6f0002",
  code: "THANDO1",
  status: "active",
  displayName: "Thando D.",
  referrals: 4,
  agreementAcceptedAt: "2026-11-01T08:00:00.000Z",
  agreementSignedName: "Thando Dlamini",
  dueCents: 15000,
};

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { id: "x" } }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function renderPanel(partners: AdminPartner[]) {
  return render(
    <PartnersPanel partners={partners} commissions={[]} appUrl="https://verifymzansi.com" />
  );
}

describe("staff partners panel", () => {
  it("shows the agreement and the amount due, and no rate to set", () => {
    renderPanel([PARTNER]);
    const row = screen.getByText("Thando D.").closest("li")!;
    expect(within(row).getByText(/Agreement accepted .* by Thando Dlamini/)).toBeVisible();
    expect(within(row).getByText("Due now: R150")).toBeVisible();
    expect(screen.queryByLabelText(/rate/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark paid" })).not.toBeInTheDocument();
  });

  it("records a payout for exactly the amount shown, with one request id per partner", async () => {
    vi.stubGlobal(
      "prompt",
      vi.fn().mockReturnValueOnce("EFT VM-PART-0001").mockReturnValueOnce("Monthly partner payout")
    );
    // The message names the amount the database recorded (a repeated request
    // returns the first payout), not the amount on the page.
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: { id: "x", amount_cents: 12000 } }), { status: 200 })
    );
    renderPanel([PARTNER]);
    fireEvent.click(screen.getByRole("button", { name: "Record payout" }));
    expect(await screen.findByText(/Now make the EFT for exactly R120/)).toBeVisible();
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
    expect(body).toMatchObject({
      action: "partner.payout",
      partnerId: PARTNER.id,
      expectedCents: 15000,
      reference: "EFT VM-PART-0001",
      reason: "Monthly partner payout",
    });
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("offers no payout under R100 and shows a refund to take back", () => {
    renderPanel([
      { ...PARTNER, id: "a", dueCents: 9999 },
      {
        ...PARTNER,
        id: "b",
        code: "NEG1",
        displayName: "Other",
        dueCents: -2000,
        agreementAcceptedAt: null,
      },
    ]);
    expect(screen.queryByRole("button", { name: "Record payout" })).not.toBeInTheDocument();
    expect(screen.getByText("Refunds to take back: R20")).toBeVisible();
    expect(screen.getByText("Agreement not accepted yet")).toBeVisible();
  });
});
