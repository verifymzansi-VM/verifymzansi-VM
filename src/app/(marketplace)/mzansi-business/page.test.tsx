import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MzansiBusinessPage from "./page";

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
  render(await MzansiBusinessPage());
}

const { mockCookies } = vi.hoisted(() => ({
  mockCookies: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
}));

vi.mock("./grid", () => ({
  MzansiBusinessGrid: () => <div data-testid="mzansi-business-grid" />,
}));

vi.mock("./filter-sync", () => ({
  MzansiBusinessFilterSync: () => null,
}));

vi.mock("@/components/layout", () => ({
  PageHeader: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/listings/listing-skeleton", () => ({
  ListingGridSkeleton: () => <div />,
}));

vi.mock("./discovery-bar", () => ({
  BusinessDiscoveryBar: () => <div />,
}));

vi.mock("@/components/listings/business-filter-drawer", () => ({
  BusinessFilterDrawer: () => <div />,
}));

vi.mock("@/components/ui/skeleton", () => ({
  Skeleton: () => <div />,
}));

vi.mock("@/lib/utils/placeholder-content", () => ({
  isPlaceholderMarketplaceContent: () => false,
}));

describe("MzansiBusinessPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCookies.mockResolvedValue({
      get: vi.fn().mockReturnValue(undefined),
    });
  });

  it("opens with the Mzansi Business welcome instead of the swiping showroom", async () => {
    await renderPage();

    expect(categoryShowroomSpy).toHaveBeenCalledWith({ vertical: "business" });
    expect(screen.getByTestId("category-showroom")).toBeInTheDocument();
  });

  it("shows no trust strip under the business welcome", async () => {
    await renderPage();

    expect(screen.queryByText("Phone & ID checked")).not.toBeInTheDocument();
  });
});
