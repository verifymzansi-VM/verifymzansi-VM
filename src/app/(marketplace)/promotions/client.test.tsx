/**
 * @vitest-environment jsdom
 */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PromotionsExplorer } from "./client";

const {
  replaceMock,
  usePathnameMock,
  useRouterMock,
  useSearchParamsMock,
  fetchMock,
  impressionsSpy,
} = vi.hoisted(() => ({
  replaceMock: vi.fn(),
  usePathnameMock: vi.fn(),
  useRouterMock: vi.fn(),
  useSearchParamsMock: vi.fn(),
  fetchMock: vi.fn(),
  impressionsSpy: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: usePathnameMock,
  useRouter: useRouterMock,
  useSearchParams: useSearchParamsMock,
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    [key: string]: unknown;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("next/image", () => ({
  default: ({
    src,
    alt,
    fill: _fill,
    sizes: _sizes,
    priority: _priority,
    ...props
  }: Record<string, unknown> & { src: string; alt: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...props} />
  ),
}));

vi.mock("@/components/layout", () => ({
  PageHeader: ({
    title,
    description,
    children,
  }: {
    title: string;
    description?: string;
    children?: React.ReactNode;
  }) => (
    <div>
      <h1>{title}</h1>
      {description ? <p>{description}</p> : null}
      {children}
    </div>
  ),
}));

vi.mock("@/components/listings/promotion-filter-panel", () => ({
  PromotionFilterPanel: ({
    onProvinceChange,
    onSubcategoryChange,
    onDetailChange,
  }: Record<string, (...values: unknown[]) => void>) => (
    <>
      <button data-testid="promotion-filter-panel" onClick={() => onProvinceChange("Limpopo")}>
        Limpopo
      </button>
      <button onClick={() => onSubcategoryChange("car_rental_tourism")}>Car rental</button>
      <button onClick={() => onDetailChange("sleeps", "4")}>Sleeps 4</button>
      <button onClick={() => onDetailChange("entry", undefined)}>Any entry</button>
    </>
  ),
}));

vi.mock("@/components/listings/promotion-filter-drawer", () => ({
  PromotionFilterDrawer: () => <div data-testid="promotion-filter-drawer" />,
}));

vi.mock("@/components/listings/promotion-card", () => ({
  PromotionCard: ({ title }: { title: string }) => <div>{title}</div>,
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({
    asChild,
    children,
    ...props
  }: {
    asChild?: boolean;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => {
    if (asChild && React.isValidElement(children)) {
      return React.cloneElement(children, props);
    }

    return <button {...props}>{children}</button>;
  },
}));

vi.mock("@/components/ui/card", () => ({
  Card: ({ children, ...props }: { children: React.ReactNode; [key: string]: unknown }) => (
    <div {...props}>{children}</div>
  ),
  CardContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/ui/badge", () => ({
  Badge: ({ children, ...props }: { children: React.ReactNode; [key: string]: unknown }) => (
    <span {...props}>{children}</span>
  ),
}));

vi.mock("@/components/ui/video-card-player", () => ({
  VideoCardPlayer: ({ src }: { src: string }) => <div>{src}</div>,
}));

vi.mock("@/components/listings/business-card", () => ({
  BusinessCard: ({ name }: { name: string }) => <div>{name}</div>,
}));

vi.mock("@/components/analytics/analytics-impressions", () => ({
  AnalyticsImpressions: (props: unknown) => {
    impressionsSpy(props);
    return null;
  },
}));

describe("PromotionsExplorer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePathnameMock.mockReturnValue("/tourism-events");
    useRouterMock.mockReturnValue({ replace: replaceMock });
    useSearchParamsMock.mockReturnValue(
      new URLSearchParams() as ReturnType<typeof useSearchParamsMock>
    );
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        promotions: [],
        accountProfiles: [],
        sellers: [],
        businesses: [],
        total: 0,
        page: 1,
        limit: 24,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  it("cancels obsolete requests and sends only the selected shortcut to its feed", async () => {
    useSearchParamsMock.mockReturnValue(
      new URLSearchParams("tab=tourism&subcategory=car_rental_tourism&page=invalid")
    );
    const { rerender } = render(<PromotionsExplorer />);
    expect(fetchMock.mock.calls[0][0]).toContain(
      "page=1&limit=24&category=tourism_hospitality&subcategory=car_rental_tourism"
    );
    const signal = fetchMock.mock.calls[0][1].signal;
    useSearchParamsMock.mockReturnValue(
      new URLSearchParams("tab=events&event_type=sports_event&page=999")
    );
    rerender(<PromotionsExplorer />);
    expect(signal.aborted).toBe(true);
    expect(fetchMock.mock.calls[1][0]).toContain(
      "page=100&limit=24&type=event&event_type=sports_event"
    );
    await waitFor(() => expect(screen.queryByTestId("promotions-grid-loading")).toBeNull());
  });

  it("offers a retry if an invalid success response would otherwise look empty", async () => {
    useSearchParamsMock.mockReturnValue(new URLSearchParams("tab=events"));
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => null });
    render(<PromotionsExplorer />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("renders All, Tourism and Events tabs", async () => {
    render(<PromotionsExplorer />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });

    const tablist = screen.getByRole("tablist");
    const tabs = within(tablist)
      .getAllByRole("tab")
      .map((tab) => tab.textContent?.trim());

    expect(tabs).toEqual(["All", "Tourism", "Events"]);
  });

  it("mixes tourism businesses and events on the landing view", async () => {
    render(<PromotionsExplorer />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/businesses?page=1&limit=12&category=tourism_hospitality"),
        expect.anything()
      );
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/promotions?page=1&limit=12&type=event"),
        expect.anything()
      );
    });

    expect(screen.getByRole("tab", { name: /All/i })).toHaveAttribute("aria-selected", "true");
  });

  it("shows only tourism businesses on the Tourism tab", async () => {
    useSearchParamsMock.mockReturnValue(
      new URLSearchParams("tab=tourism") as ReturnType<typeof useSearchParamsMock>
    );

    render(<PromotionsExplorer />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/businesses?page=1&limit=24&category=tourism_hospitality"),
        expect.anything()
      );
    });

    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/promotions"),
      expect.anything()
    );
  });

  it("returns to the mixed view from a single tab", async () => {
    useSearchParamsMock.mockReturnValue(
      new URLSearchParams("tab=events&type=event") as ReturnType<typeof useSearchParamsMock>
    );

    render(<PromotionsExplorer />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("tab", { name: /All/i }));

    expect(replaceMock).toHaveBeenCalledWith("/tourism-events", expect.anything());
  });

  it.each([
    ["", "All"],
    ["tab=tourism", "Tourism"],
    ["tab=events&type=event", "Events"],
  ])("colours only the chosen tab (%s)", async (query, chosen) => {
    useSearchParamsMock.mockReturnValue(
      new URLSearchParams(query) as ReturnType<typeof useSearchParamsMock>
    );
    render(<PromotionsExplorer />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    for (const tab of screen.getAllByRole("tab")) {
      if (tab.textContent?.trim() === chosen) expect(tab).not.toHaveClass("border-transparent");
      else expect(tab).toHaveClass("border-transparent", "text-muted-foreground");
    }
  });

  it.each([
    ["subcategory=guest_house_bnb", "Tourism", "subcategory=guest_house_bnb"],
    ["event_type=food_wine", "Events", "event_type=food_wine"],
  ])("opens the category's own tab for a link without one (%s)", async (query, tab, sent) => {
    useSearchParamsMock.mockReturnValue(
      new URLSearchParams(query) as ReturnType<typeof useSearchParamsMock>
    );
    render(<PromotionsExplorer />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    expect(fetchMock.mock.calls[0][0]).toContain(sent);
    expect(screen.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
  });

  it("keeps the search, sponsor and place but not the category when the tab changes", async () => {
    useSearchParamsMock.mockReturnValue(
      new URLSearchParams(
        "tab=tourism&subcategory=hotel_resort&q=braai&org=seda&province=Gauteng&city=Pretoria"
      ) as ReturnType<typeof useSearchParamsMock>
    );
    render(<PromotionsExplorer />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    expect(replaceMock).toHaveBeenCalledWith(
      "/tourism-events?tab=events&type=event&q=braai&org=seda&province=Gauteng&city=Pretoria",
      expect.anything()
    );
  });

  it("shows a choice at once and builds the next one on it while the address is still changing", async () => {
    // Like Next's router: the new address suspends the transition until it is ready.
    let arrive = () => {};
    let setAddress: (next: Promise<URLSearchParams>) => void = () => {};
    useSearchParamsMock.mockImplementation(() => {
      const [address, set] = React.useState<URLSearchParams | Promise<URLSearchParams>>(
        () => new URLSearchParams()
      );
      setAddress = set;
      return address instanceof Promise ? React.use(address) : address;
    });
    replaceMock.mockImplementation((href: string) => {
      const next = new URL(href, "https://example.test").searchParams;
      setAddress(
        new Promise((resolve) => {
          arrive = () => resolve(next);
        })
      );
    });
    render(<PromotionsExplorer />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    expect(screen.getByRole("tab", { name: "Events" })).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByTestId("promotion-filter-panel"));
    expect(replaceMock).toHaveBeenLastCalledWith(
      "/tourism-events?tab=events&type=event&province=Limpopo",
      expect.anything()
    );

    await act(async () => arrive());
    expect(screen.getByRole("tab", { name: "Events" })).toHaveAttribute("aria-selected", "true");
    expect(fetchMock.mock.lastCall?.[0]).toContain("province=Limpopo");
  });

  it("gives the selected Events tab dark text on its amber fill (contrast at least 4.5:1)", async () => {
    useSearchParamsMock.mockReturnValue(
      new URLSearchParams("tab=events&type=event") as ReturnType<typeof useSearchParamsMock>
    );

    render(<PromotionsExplorer />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });

    const eventsTab = screen.getByRole("tab", { name: /Events/i });
    expect(eventsTab).toHaveAttribute("aria-selected", "true");
    expect(eventsTab).toHaveClass("bg-amber-500");
    expect(eventsTab).toHaveClass("text-amber-950");
    expect(eventsTab).not.toHaveClass("text-white");
  });

  it.each([
    ["", "No stays or events yet"],
    ["tab=tourism", "No stays or places yet"],
    ["tab=events&type=event", "No events yet"],
  ])("says the area is empty, not filtered, when nothing is posted (%s)", async (query, title) => {
    useSearchParamsMock.mockReturnValue(
      new URLSearchParams(query) as ReturnType<typeof useSearchParamsMock>
    );

    render(<PromotionsExplorer />);

    const empty = await screen.findByTestId("promotions-grid-empty");
    expect(empty).toHaveAttribute("data-grid-state", "empty");
    expect(within(empty).getByText(title)).toBeInTheDocument();
    expect(
      within(empty).getByText("Be the first ID-reviewed host to list on Tourism & Events.")
    ).toBeInTheDocument();
    expect(within(empty).queryByRole("button", { name: /clear all filters/i })).toBeNull();
    expect(within(empty).queryByText(/match your filters/i)).toBeNull();
  });

  it.each(["province=Gauteng", "page=9"])(
    "keeps the filter message and Clear all filters when nothing matches (%s)",
    async (query) => {
      useSearchParamsMock.mockReturnValue(
        new URLSearchParams(query) as ReturnType<typeof useSearchParamsMock>
      );

      render(<PromotionsExplorer />);

      const empty = await screen.findByTestId("promotions-grid-empty");
      expect(empty).toHaveAttribute("data-grid-state", "filtered-empty");
      expect(within(empty).getByText("Nothing matches your filters")).toBeInTheDocument();
      fireEvent.click(within(empty).getByRole("button", { name: /clear all filters/i }));
      expect(replaceMock).toHaveBeenCalledWith("/tourism-events", expect.anything());
    }
  );

  it("switches to Events tab and updates the query string", async () => {
    render(<PromotionsExplorer />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("tab", { name: /Events/i }));

    expect(replaceMock).toHaveBeenCalledWith(
      expect.stringContaining("tab=events"),
      expect.anything()
    );
  });

  it("uses a roving tabindex and moves between tabs with the arrow keys", async () => {
    render(<PromotionsExplorer />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });

    const allTab = screen.getByRole("tab", { name: /All/i });
    const tourismTab = screen.getByRole("tab", { name: /Tourism/i });
    const eventsTab = screen.getByRole("tab", { name: /Events/i });
    expect(allTab).toHaveAttribute("tabindex", "0");
    expect(tourismTab).toHaveAttribute("tabindex", "-1");
    expect(eventsTab).toHaveAttribute("tabindex", "-1");

    fireEvent.keyDown(allTab, { key: "ArrowRight" });
    expect(tourismTab).toHaveFocus();
    expect(replaceMock).toHaveBeenCalledWith(
      expect.stringContaining("tab=tourism"),
      expect.anything()
    );

    fireEvent.keyDown(allTab, { key: "End" });
    expect(eventsTab).toHaveFocus();
    expect(replaceMock).toHaveBeenCalledWith(
      expect.stringContaining("tab=events"),
      expect.anything()
    );
  });

  it("exposes canonical tourism creation links on the tourism tab", async () => {
    render(<PromotionsExplorer />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });

    const links = screen.getAllByRole("link", { name: /List a stay or place/i });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/post/create-tourism");
    }
  });

  it("exposes canonical event creation links on the events tab", async () => {
    useSearchParamsMock.mockReturnValue(
      new URLSearchParams("tab=events") as ReturnType<typeof useSearchParamsMock>
    );

    render(<PromotionsExplorer />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/promotions?page=1&limit=24&type=event"),
        expect.anything()
      );
    });

    const links = screen.getAllByRole("link", { name: /List an event/i });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/post/create-tourism?type=event");
    }
  });

  it("treats the legacy type=event URL as the events tab", async () => {
    useSearchParamsMock.mockReturnValue(
      new URLSearchParams("type=event") as ReturnType<typeof useSearchParamsMock>
    );

    render(<PromotionsExplorer />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/promotions?page=1&limit=24&type=event"),
        expect.anything()
      );
    });

    expect(screen.getAllByRole("link", { name: /List an event/i }).length).toBeGreaterThan(0);
  });

  it("tracks list impressions for both tourism businesses and events once loaded", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/api/businesses")) {
        return {
          ok: true,
          json: async () => ({
            businesses: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                business_name: "Kruger Lodge",
                business_type: "accommodation",
                category: "tourism_hospitality",
                location_province: "Mpumalanga",
                location_city: "Hazyview",
                created_at: "2026-03-01T00:00:00.000Z",
              },
            ],
            total: 1,
            page: 1,
            limit: 12,
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          promotions: [
            {
              id: "22222222-2222-4222-8222-222222222222",
              title: "Soweto Jazz Night",
              price_cents: 15000,
              price_negotiable: false,
              location_province: "Gauteng",
              location_city: "Johannesburg",
              promotion_type: "event",
              view_count: 0,
              created_at: "2026-03-01T00:00:00.000Z",
            },
          ],
          accountProfiles: [],
          businesses: [],
          total: 1,
          page: 1,
          limit: 12,
        }),
      };
    });

    render(<PromotionsExplorer />);
    await waitFor(() => expect(impressionsSpy).toHaveBeenCalled());
    const lastCall = impressionsSpy.mock.calls.at(-1)?.[0] as {
      items: Array<{ table: string; id: string }>;
      surface: string;
    };
    expect(lastCall.surface).toBe("tourism_list");
    expect(lastCall.items).toEqual([
      { table: "businesses", id: "11111111-1111-4111-8111-111111111111" },
      { table: "promotions", id: "22222222-2222-4222-8222-222222222222" },
    ]);
  });

  describe("detail filters", () => {
    const open = async (address: string) => {
      useSearchParamsMock.mockReturnValue(new URLSearchParams(address));
      render(<PromotionsExplorer />);
      await waitFor(() => expect(screen.queryByTestId("promotions-grid-loading")).toBeNull());
      return new URL(String(fetchMock.mock.calls[0][0]), "https://example.test").searchParams;
    };
    const address = () =>
      new URL(String(replaceMock.mock.lastCall?.[0]), "https://example.test").searchParams;

    it("sends only the details of the chosen category", async () => {
      const sent = await open(
        "tab=tourism&subcategory=hotel_resort&attr_sleeps=4&attr_amenities=Parking,Garden&attr_vehicle_types=SUV&attr_entry=free"
      );
      expect(sent.get("attr_sleeps")).toBe("4");
      expect(sent.get("attr_amenities")).toBe("Parking,Garden");
      expect(sent.has("attr_vehicle_types")).toBe(false);
      expect(sent.has("attr_entry")).toBe(false);
      expect(screen.getByText("No stays or places match your filters")).toBeInTheDocument();
    });

    it("sends event details, and none from the mixed view", async () => {
      const sent = await open("tab=events&type=event&attr_entry=paid&attr_max_price=200");
      expect(sent.get("attr_entry")).toBe("paid");
      expect(sent.get("attr_max_price")).toBe("200");
      cleanup();
      fetchMock.mockClear();
      await open("attr_entry=paid");
      for (const [url] of fetchMock.mock.calls) expect(String(url)).not.toContain("attr_");
    });

    it("adds a detail to the address, keeps it with the place and drops the page", async () => {
      await open("tab=tourism&subcategory=hotel_resort&attr_pets_allowed=true&page=2");
      fireEvent.click(screen.getByRole("button", { name: "Sleeps 4" }));
      expect(address().get("attr_sleeps")).toBe("4");
      expect(address().get("attr_pets_allowed")).toBe("true");
      expect(address().has("page")).toBe(false);
      fireEvent.click(screen.getByTestId("promotion-filter-panel"));
      expect(address().get("attr_pets_allowed")).toBe("true");
      expect(address().get("province")).toBe("Limpopo");
    });

    it("keeps only the details the new category asks for", async () => {
      await open("tab=tourism&subcategory=hotel_resort&attr_sleeps=4&attr_max_price=900");
      fireEvent.click(screen.getByRole("button", { name: "Car rental" }));
      expect(address().get("subcategory")).toBe("car_rental_tourism");
      expect(address().get("attr_max_price")).toBe("900");
      expect(address().has("attr_sleeps")).toBe(false);
    });

    it("clears the highest price with paid entry, and every detail with the tab", async () => {
      await open(
        "tab=events&type=event&attr_entry=paid&attr_max_price=200&attr_event_date=2026-12-24"
      );
      fireEvent.click(screen.getByRole("button", { name: "Any entry" }));
      expect(address().has("attr_max_price")).toBe(false);
      expect(address().get("attr_event_date")).toBe("2026-12-24");
      fireEvent.click(screen.getByRole("tab", { name: /tourism/i }));
      expect(address().toString()).toBe("tab=tourism");
    });
  });
});
