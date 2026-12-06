import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MzansiMarketPage from "./page";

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
  render(await MzansiMarketPage());
}

const { pageHeaderSpy } = vi.hoisted(() => ({
  pageHeaderSpy: vi.fn(),
}));

vi.mock("./grid", () => ({
  MzansiMarketGrid: () => <div data-testid="mzansi-market-grid" />,
}));

vi.mock("./url-filter-sync", () => ({
  MarketplaceUrlFilterSync: () => null,
}));

vi.mock("@/components/layout", () => ({
  PageHeader: ({ children, ...props }: { children?: React.ReactNode; title?: string }) => {
    pageHeaderSpy(props);
    return <div>{children}</div>;
  },
}));

vi.mock("@/components/listings/listing-filter-sidebar", () => ({
  ListingFilterSidebar: () => <div />,
}));

vi.mock("@/components/listings/listing-filter-drawer", () => ({
  ListingFilterDrawer: () => <div />,
}));

vi.mock("@/components/listings/listing-grid-header", () => ({
  ListingGridHeader: () => <div />,
}));

vi.mock("@/lib/utils/placeholder-content", () => ({
  isPlaceholderMarketplaceContent: () => false,
}));

vi.mock("@/lib/utils/request-context", () => ({
  getOptionalCookieStore: vi.fn().mockResolvedValue(undefined),
  readCookieValue: vi.fn().mockReturnValue(undefined),
}));

describe("MzansiMarketPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("opens with the Mzansi Market welcome instead of the swiping showroom", async () => {
    await renderPage();

    expect(categoryShowroomSpy).toHaveBeenCalledWith({ vertical: "market" });
    expect(screen.getByTestId("category-showroom")).toBeInTheDocument();
  });

  it("shows no trust strip under the market welcome", async () => {
    await renderPage();

    expect(screen.queryByText("Phone & ID checked")).not.toBeInTheDocument();
  });

  it("uses Mzansi Market as the primary page heading", async () => {
    await renderPage();

    expect(pageHeaderSpy).toHaveBeenCalledWith(expect.objectContaining({ title: "Mzansi Market" }));
  });
});
