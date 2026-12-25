import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PartnerDashboard } from "@/lib/partners/partner-overview";
import { PARTNER_AGREEMENT_POINTS } from "@/lib/partners/partner-agreement";
import { PartnerOverview } from "./partner-overview";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const NOW = new Date("2026-11-21T08:00:00.000Z");

function partner(overrides: Partial<PartnerDashboard> = {}): PartnerDashboard {
  return {
    code: "THANDO1",
    status: "active",
    rateBps: 2000,
    referrals: 7,
    payingReferrals: 3,
    totals: { PENDING: 12000, APPROVED: 4500, PAID: 30000, REVERSED: 1000 },
    recent: [
      {
        id: "a",
        amountCents: 12000,
        baseCents: 60000,
        status: "PENDING",
        createdAt: "2026-11-20T10:00:00.000Z",
        eligibleAt: "2026-12-20T10:00:00.000Z",
        manual: false,
      },
      {
        id: "b",
        amountCents: 1000,
        baseCents: 5000,
        status: "REVERSED",
        createdAt: "2026-11-02T10:00:00.000Z",
        eligibleAt: "2026-12-02T10:00:00.000Z",
        manual: false,
      },
      {
        id: "c",
        amountCents: 4500,
        baseCents: 22500,
        status: "APPROVED",
        createdAt: "2026-10-01T10:00:00.000Z",
        eligibleAt: "2026-10-31T10:00:00.000Z",
        manual: false,
      },
    ],
    agreementAcceptedAt: "2026-11-01T08:00:00.000Z",
    dueCents: 4500,
    clawbackCents: 0,
    payouts: [
      {
        id: "p1",
        createdAt: "2026-11-05T08:00:00.000Z",
        reference: "EFT VM-PART-0001",
        amountCents: 30000,
      },
    ],
    ...overrides,
  };
}

function figure(scope: HTMLElement, name: string) {
  const term = Array.from(scope.querySelectorAll("dt")).find((dt) => dt.textContent === name);
  return term?.nextSibling?.textContent;
}

describe("PartnerOverview", () => {
  it("shows this month's earnings (less reversals) and the approved next payout", () => {
    render(<PartnerOverview partner={partner()} appUrl="https://verifymzansi.com" now={NOW} />);
    const band = screen.getByRole("region", { name: "This month" });
    expect(figure(band, "Earned this month")).toBe("R120");
    expect(figure(band, "Next payout")).toBe("R45");
    expect(
      within(band).getByText("Includes commission still in its waiting period.")
    ).toBeVisible();
  });

  it("keeps the waiting-period line when the latest 50 commissions are all from this month", () => {
    const row = partner().recent[0]!;
    const recent = Array.from({ length: 50 }, (_, i) => ({ ...row, id: `r${i}` }));
    render(
      <PartnerOverview partner={partner({ recent })} appUrl="https://verifymzansi.com" now={NOW} />
    );
    const band = screen.getByRole("region", { name: "This month" });
    expect(
      within(band).getByText("Includes commission still in its waiting period.")
    ).toBeVisible();
    expect(within(band).getByText("From your latest 50 commissions.")).toBeVisible();
  });

  it("states the rate, the 12 months, the 30-day wait and the R100 payout floor", () => {
    const { container } = render(
      <PartnerOverview partner={partner()} appUrl="https://verifymzansi.com" now={NOW} />
    );
    const text = container.textContent ?? "";
    expect(text).toContain("You earn 20% of what each business you refer pays");
    expect(text).toContain("for 12 months from its first payment");
    expect(text).toContain("Each commission waits 30 days");
    expect(text).toContain("Paid monthly from R100.");
  });

  it("shows the agreement until the partner accepts it, and says nothing is earned before", () => {
    render(
      <PartnerOverview
        partner={partner({ agreementAcceptedAt: null, status: "pending" })}
        appUrl="https://verifymzansi.com"
        now={NOW}
      />
    );
    expect(screen.getByRole("heading", { name: "Partner agreement" })).toBeVisible();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(
      expect.arrayContaining([...PARTNER_AGREEMENT_POINTS])
    );
    expect(screen.getByRole("textbox", { name: "Your full name" })).toBeVisible();
    expect(screen.getByRole("button", { name: "I accept" })).toBeDisabled();
    expect(screen.getByText(/You earn nothing until you accept/)).toBeVisible();
  });

  it("hides the agreement once accepted", () => {
    render(<PartnerOverview partner={partner()} appUrl="https://verifymzansi.com" now={NOW} />);
    expect(screen.queryByRole("heading", { name: "Partner agreement" })).not.toBeInTheDocument();
    expect(screen.queryByText(/You earn nothing until/)).not.toBeInTheDocument();
  });

  it("shows a refund to take back, and no negative next payout", () => {
    render(
      <PartnerOverview
        partner={partner({ dueCents: -2000, clawbackCents: 6500 })}
        appUrl="https://verifymzansi.com"
        now={NOW}
      />
    );
    const band = screen.getByRole("region", { name: "This month" });
    expect(figure(band, "Next payout")).toBe("R0");
    expect(figure(document.body, "Taken off your next payout")).toBe("R65");
  });

  it("lists payouts with their date, bank reference and amount", () => {
    render(<PartnerOverview partner={partner()} appUrl="https://verifymzansi.com" now={NOW} />);
    const list = screen.getByRole("heading", { name: "Payouts" }).nextSibling as HTMLElement;
    expect(within(list).getByRole("listitem").textContent).toMatch(
      /^R300.*5 Nov 2026 · EFT VM-PART-0001$/
    );
  });

  it("shows progress counts and money by stage", () => {
    const { container } = render(
      <PartnerOverview partner={partner()} appUrl="https://verifymzansi.com" now={NOW} />
    );
    expect(figure(container, "Signed up")).toBe("7");
    expect(figure(container, "Paying")).toBe("3");
    expect(figure(container, "Pending")).toBe("R120");
    expect(figure(container, "Approved")).toBe("R45");
    expect(figure(container, "Paid")).toBe("R300");
  });

  it("offers the referral link's QR code as a PNG download, drawn on the server", () => {
    render(<PartnerOverview partner={partner()} appUrl="https://verifymzansi.com" now={NOW} />);
    const link = screen.getByRole("link", { name: "Download QR code" });
    expect(link.getAttribute("href")).toMatch(/^data:image\/png;base64,/);
    expect(link).toHaveAttribute("download", "verifymzansi-partner-THANDO1.png");
  });

  it("links to the partner guide, the partner rules and contact", () => {
    render(<PartnerOverview partner={partner()} appUrl="https://verifymzansi.com" now={NOW} />);
    expect(screen.getByRole("link", { name: "Partner rules" })).toHaveAttribute(
      "href",
      "/terms#partners"
    );
    expect(screen.getByRole("link", { name: "Contact us" })).toHaveAttribute(
      "href",
      "/contact?topic=general_support"
    );
    expect(screen.getByRole("link", { name: "Partner guide" })).toHaveAttribute(
      "href",
      "/partner-programme"
    );
  });

  it("keeps today's recent commission list: each payment's amount and its commission", () => {
    render(<PartnerOverview partner={partner()} appUrl="https://verifymzansi.com" now={NOW} />);
    const list = screen.getByRole("heading", { name: "Recent commission" })
      .nextSibling as HTMLElement;
    const rows = within(list)
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/^R120on R600 · .*Pending/);
    expect(rows[1]).toMatch(/^R10on R50 · .*Reversed/);
    expect(rows[2]).toMatch(/^R45on R225 · .*Approved/);
  });

  it("shows the partner's status in words", () => {
    render(<PartnerOverview partner={partner()} appUrl="https://verifymzansi.com" now={NOW} />);
    expect(screen.getByText("Active")).toBeVisible();
    expect(screen.queryByText("active")).toBeNull();
  });

  it("shows no customer names", () => {
    render(<PartnerOverview partner={partner()} appUrl="https://verifymzansi.com" now={NOW} />);
    expect(screen.queryByRole("heading", { name: "Customers" })).not.toBeInTheDocument();
  });
});
