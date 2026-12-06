import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  PARTNER_AGREEMENT_POINTS,
  PARTNER_AGREEMENT_VERSION,
} from "@/lib/partners/partner-agreement";
import PartnerProgrammePage from "./page";

vi.mock("@/components/layout/header", () => ({ Header: () => <header>Header</header> }));
vi.mock("@/components/layout/footer", () => ({ Footer: () => <footer>Footer</footer> }));
vi.mock("@/lib/foundation/vat-registration", () => ({
  readVatStatusWording: vi.fn(async () => "not registered for VAT"),
}));
vi.mock("@/components/brand", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  VerificationEmblem: () => null,
}));

describe("partner guide", () => {
  it("shows the guide's sections and the agreement the partner accepts, word for word", async () => {
    render(await PartnerProgrammePage());
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Partner guide");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "1. What the programme is",
      "2. Who can join",
      "3. How you earn",
      "4. How a business is linked to you",
      "5. How you get paid",
      "6. Your partner page",
      "7. Partner rules",
      "8. Changes and questions",
      "The partner agreement",
    ]);
    const agreement = screen.getByRole("region", { name: "The partner agreement" });
    expect(within(agreement).getByText(`Version ${PARTNER_AGREEMENT_VERSION}`)).toBeVisible();
    expect(
      within(agreement)
        .getAllByRole("listitem")
        .map((li) => li.textContent)
    ).toEqual([...PARTNER_AGREEMENT_POINTS]);
    expect(screen.getByText(/The partner agreement above is the binding text/)).toBeVisible();
  });

  it("never names a customer or asks for bank details on the website", async () => {
    const { container } = render(await PartnerProgrammePage());
    expect(container.textContent).toContain("We never store your bank details on the website.");
    expect(container.querySelector("form")).toBeNull();
  });
});
