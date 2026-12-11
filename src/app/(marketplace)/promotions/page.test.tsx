import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PromotionsPage from "./page";

const { categoryShowroomSpy } = vi.hoisted(() => ({
  categoryShowroomSpy: vi.fn(),
}));

vi.mock("@/components/showrooms/category-showroom", () => ({
  CategoryShowroom: (props: { vertical: string }) => {
    categoryShowroomSpy(props);
    return <section data-testid="category-showroom" />;
  },
}));

async function renderPage() {
  render(await PromotionsPage());
}

const { mockCookies, mockGetOwnerColumn } = vi.hoisted(() => ({
  mockCookies: vi.fn(),
  mockGetOwnerColumn: vi.fn(),
}));

const { mockLoadShowroomItems } = vi.hoisted(() => ({
  mockLoadShowroomItems: vi.fn(),
}));

vi.mock("@/lib/showroom/feed", () => ({
  loadShowroomItems: mockLoadShowroomItems,
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
}));

vi.mock("./client", () => ({
  PromotionsExplorer: () => <div data-testid="promotions-explorer" />,
}));

vi.mock("@/lib/account/compat", () => ({
  getOwnerColumn: mockGetOwnerColumn,
}));

vi.mock("@/lib/utils/media-url", () => ({
  normalizeMediaUrl: (value: string) => value,
}));

vi.mock("@/lib/utils/placeholder-content", () => ({
  isPlaceholderMarketplaceContent: (title?: string | null, description?: string | null) => {
    const content = `${title ?? ""} ${description ?? ""}`.toLowerCase();
    return content.includes("placeholder");
  },
}));

describe("PromotionsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetOwnerColumn.mockResolvedValue("owner_id");
    mockCookies.mockResolvedValue({
      get: vi.fn().mockReturnValue(undefined),
    });
    mockLoadShowroomItems.mockResolvedValue([]);
  });

  it("opens with the Tourism & Events welcome instead of the swiping showroom", async () => {
    await renderPage();

    expect(categoryShowroomSpy).toHaveBeenCalledWith({ vertical: "tourism" });
    expect(screen.getByTestId("category-showroom")).toBeInTheDocument();
  });

  it("shows no trust strip under the tourism welcome", async () => {
    await renderPage();

    expect(screen.queryByText("Phone & ID checked")).not.toBeInTheDocument();
  });

  it("still shows the welcome and the explorer when owner detection fails", async () => {
    mockGetOwnerColumn.mockRejectedValue(new Error("Supabase probe failed"));

    await renderPage();

    expect(screen.getByTestId("category-showroom")).toBeInTheDocument();
    expect(screen.getByTestId("promotions-explorer")).toBeInTheDocument();
    expect(screen.queryByText("Phone & ID checked")).not.toBeInTheDocument();
  });

  it("has no Follow us strip below the list (the footer links the official accounts)", async () => {
    await renderPage();

    expect(screen.queryByRole("heading", { name: "Follow us" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Our social media" })).not.toBeInTheDocument();
  });
});
