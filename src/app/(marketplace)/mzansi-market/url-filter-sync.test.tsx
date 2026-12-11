import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import { cloneMarketplaceFilters, useMarketplaceStore } from "@/stores";
import { MarketplaceUrlFilterSync } from "./url-filter-sync";

const { replaceMock, navigation } = vi.hoisted(() => ({
  replaceMock: vi.fn(),
  navigation: { params: new URLSearchParams() },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/mzansi-market",
  useRouter: () => ({ replace: replaceMock }),
  useSearchParams: () => navigation.params,
}));

function setUrl(query: string) {
  navigation.params = new URLSearchParams(query);
}

const written = () => replaceMock.mock.calls.map(([href]) => href as string);

describe("MarketplaceUrlFilterSync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUrl("");
    useMarketplaceStore.setState({
      activeArea: "MZANSI_MARKET",
      filters: cloneMarketplaceFilters(),
      page: 1,
    });
  });

  it("loads category and query from the address", async () => {
    setUrl("category=vehicles&q=iphone");
    render(<MarketplaceUrlFilterSync />);

    await waitFor(() =>
      expect(useMarketplaceStore.getState().filters).toMatchObject({
        category: "vehicles",
        query: "iphone",
        attributes: {},
      })
    );
  });

  it("maps legacy category aliases and rewrites the canonical address", async () => {
    setUrl("category=cars");
    render(<MarketplaceUrlFilterSync />);

    await waitFor(() => expect(written()).toEqual(["/mzansi-market?category=vehicles"]));
  });

  it("trims the query and drops an unknown category", async () => {
    setUrl("category=not_real&q=%20%20tv%20%20");
    render(<MarketplaceUrlFilterSync />);

    await waitFor(() => expect(written()).toEqual(["/mzansi-market?q=tv"]));
  });

  it("never writes the previous category back when a chip changes the address", async () => {
    setUrl("category=vehicles");
    const view = render(<MarketplaceUrlFilterSync />);
    await waitFor(() => expect(useMarketplaceStore.getState().filters.category).toBe("vehicles"));

    for (const category of ["property", "electronics", "vehicles"]) {
      setUrl(`category=${category}`);
      view.rerender(<MarketplaceUrlFilterSync />);
      await waitFor(() => expect(useMarketplaceStore.getState().filters.category).toBe(category));
    }

    expect(written()).toEqual([]);
  });

  it("does not load its own out-of-date address back after a quick second change", async () => {
    setUrl("category=vehicles");
    const view = render(<MarketplaceUrlFilterSync />);
    await waitFor(() => expect(useMarketplaceStore.getState().filters.category).toBe("vehicles"));

    act(() => useMarketplaceStore.getState().setFilter("category", "property"));
    act(() => useMarketplaceStore.getState().setFilter("category", "electronics"));
    expect(written()).toEqual([
      "/mzansi-market?category=property",
      "/mzansi-market?category=electronics",
    ]);

    // The first write arrives late: the filters stay on electronics.
    setUrl("category=property");
    view.rerender(<MarketplaceUrlFilterSync />);
    expect(useMarketplaceStore.getState().filters.category).toBe("electronics");

    setUrl("category=electronics");
    view.rerender(<MarketplaceUrlFilterSync />);
    expect(useMarketplaceStore.getState().filters.category).toBe("electronics");
    expect(written()).toHaveLength(2);
  });
});
