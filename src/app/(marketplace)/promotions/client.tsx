"use client";

import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useOptimistic,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { CATEGORY_LISTINGS_ID } from "@/components/showrooms/category-showroom-content";
import { feedSourceAttribute } from "@/lib/feed/session";
import { AnalyticsImpressions } from "@/components/analytics/analytics-impressions";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, TreePalm, CalendarDays, LayoutGrid } from "lucide-react";
import { PageHeader } from "@/components/layout";
import {
  BusinessCardGridItem,
  type BusinessCardGridRow,
} from "@/components/listings/business-card-grid-item";
import { MarketplacePaginationControls } from "@/components/listings/marketplace-pagination-controls";
import { PromotionCard } from "@/components/listings/promotion-card";
import { PromotionFilterPanel } from "@/components/listings/promotion-filter-panel";
import { PromotionFilterDrawer } from "@/components/listings/promotion-filter-drawer";
import { Button } from "@/components/ui/button";
import { GridStateMessage } from "@/components/listings/grid-state-message";
import { ListingGridSkeleton } from "@/components/listings/listing-skeleton";
import { getCitiesForProvince } from "@/lib/constants/sa-provinces";
import {
  detailAddressValues,
  detailFilterValues,
  setDetailAddress,
  type DetailFilterValues,
} from "@/lib/forms/tourism-event-filters";
import { parsePromotionFilterType, type PromotionFilterType } from "@/lib/promotions/type-taxonomy";
import {
  type BusinessCategory,
  type PromotionEventState,
  type PromotionType,
  type TrustLevel,
} from "@/types/enums";
import { getPromotionCategoryDisplayLabel } from "@/lib/utils/promotion-category";
import { triggerHaptic } from "@/lib/utils/haptics";
import { cn } from "@/lib/utils";
import { createLogger } from "@/lib/utils/logger";
import { searchLastPage, searchPagination } from "@/lib/foundation/search-depth";

const log = createLogger("PromotionsExplorer");

type ActiveTab = "all" | "tourism" | "events";

const TAB_ORDER: ActiveTab[] = ["all", "tourism", "events"];

// The mixed view loads half a page from each feed so one page stays 24 cards.
const MIXED_FEED_LIMIT = 12;

interface PromotionRow {
  id: string;
  account_profile: Pick<AccountProfileSummary, "display_name" | "trust"> | null;
  business_id: string | null;
  title: string;
  promotion_type: PromotionType;
  category: string | null;
  category_key: BusinessCategory | null;
  photos: string[] | null;
  videos: string[] | null;
  video_thumbnail: string | null;
  price_cents: number | null;
  price_negotiable: boolean;
  location_province: string;
  location_city: string;
  start_date: string | null;
  end_date: string | null;
  boost_until: string | null;
  featured_until: string | null;
  view_count: number;
  like_count?: number | null;
  viewer_has_liked?: boolean;
  focal_x: number | null;
  focal_y: number | null;
  media_width: number | null;
  media_height: number | null;
  logo_url: string | null;
  created_at: string;
}

interface AccountProfileSummary {
  user_id: string;
  display_name: string;
  trust: TrustLevel;
}

interface BusinessSummary {
  id: string;
  business_name: string;
  logo_url: string | null;
}

interface PromotionsResponse {
  promotions?: PromotionRow[];
  accountProfiles?: AccountProfileSummary[];
  sellers?: AccountProfileSummary[];
  businesses?: BusinessSummary[];
  total?: number;
  page?: number;
  limit?: number;
  error?: string;
}

interface BusinessRow extends BusinessCardGridRow {
  owner_id: string;
  like_count?: number | null;
  viewer_has_liked?: boolean;
}

interface BusinessesResponse {
  businesses?: BusinessRow[];
  total?: number;
  page?: number;
  limit?: number;
  error?: string;
}

function normalizeValue(value: string | null): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function sourceFor(
  api: "/api/businesses" | "/api/promotions",
  label: string,
  params: URLSearchParams,
  total: number | undefined
) {
  const sourceParams = new URLSearchParams(params);
  const page = Number(sourceParams.get("page")) || 1;
  sourceParams.delete("page");
  sourceParams.delete("limit");
  return feedSourceAttribute({
    kind: "list",
    label,
    api,
    params: sourceParams.toString(),
    page,
    pageSize: 24,
    total,
  });
}

export function PromotionsExplorer() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // A choice counts at once, before the address has changed, so it shows
  // straight away and the next choice builds on it instead of undoing it.
  const [searchParamKey, setSearchParamKey] = useOptimistic(searchParams.toString());
  const currentSearchParams = useMemo(() => new URLSearchParams(searchParamKey), [searchParamKey]);
  const replaceParams = useCallback(
    (params: URLSearchParams) => {
      const key = params.toString();
      startTransition(() => {
        setSearchParamKey(key);
        router.replace(key ? `${pathname}?${key}` : pathname, { scroll: false });
      });
    },
    [pathname, router, setSearchParamKey]
  );

  /* ── Active tab ── */
  // No tab in the URL is the landing view: tourism and events mixed together.
  // A category belongs to one of them, so a link with only a category opens its tab.
  const tabParam = currentSearchParams.get("tab");
  const activeTab: ActiveTab =
    tabParam === "events" || currentSearchParams.get("type") === "event"
      ? "events"
      : tabParam === "tourism" || normalizeValue(currentSearchParams.get("subcategory"))
        ? "tourism"
        : normalizeValue(currentSearchParams.get("event_type"))
          ? "events"
          : "all";
  const createHref =
    activeTab === "events" ? "/post/create-tourism?type=event" : "/post/create-tourism";
  const createLabel = activeTab === "events" ? "List an event" : "List a stay or place";

  /* ── Events state ── */
  const [eventsResponse, setEventsResponse] = useState<PromotionsResponse>({
    promotions: [],
    accountProfiles: [],
    sellers: [],
    businesses: [],
    total: 0,
    page: 1,
    limit: 24,
  });

  /* ── Tourism state ── */
  const [tourismResponse, setTourismResponse] = useState<BusinessesResponse>({
    businesses: [],
    total: 0,
    page: 1,
    limit: 24,
  });

  const [loading, setLoading] = useState(true);
  const [reloadToken, setReloadToken] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const pageNumber = Number(currentSearchParams.get("page"));
  const filters = useMemo(
    () => ({
      query: normalizeValue(currentSearchParams.get("q")),
      type: parsePromotionFilterType(currentSearchParams.get("type")) ?? undefined,
      category: normalizeValue(currentSearchParams.get("category")) as BusinessCategory | undefined,
      province: normalizeValue(currentSearchParams.get("province")),
      city: normalizeValue(currentSearchParams.get("city")),
      businessId: normalizeValue(currentSearchParams.get("business_id")),
      organisation: normalizeValue(currentSearchParams.get("org")),
      eventState: normalizeValue(currentSearchParams.get("event_state")) as
        PromotionEventState | undefined,
      subcategory: normalizeValue(currentSearchParams.get("subcategory")),
      eventType: normalizeValue(currentSearchParams.get("event_type")),
      details:
        activeTab === "all"
          ? {}
          : detailFilterValues(
              activeTab,
              normalizeValue(currentSearchParams.get("subcategory")),
              detailAddressValues(currentSearchParams)
            ),
      page: Number.isInteger(pageNumber)
        ? Math.min(searchLastPage(24), Math.max(1, pageNumber))
        : 1,
    }),
    [activeTab, currentSearchParams, pageNumber]
  );

  const updateFilters = useCallback(
    (
      updates: Record<string, string | undefined>,
      options?: { preservePage?: boolean; details?: DetailFilterValues }
    ) => {
      const next = new URLSearchParams();
      const nextFilters = {
        tab: activeTab === "all" ? undefined : activeTab,
        q: filters.query,
        type: filters.type,
        category: filters.category,
        province: filters.province,
        city: filters.city,
        business_id: filters.businessId,
        org: filters.organisation,
        event_state: filters.eventState,
        subcategory: filters.subcategory,
        event_type: filters.eventType,
        page: options?.preservePage ? String(filters.page) : undefined,
        ...updates,
      };

      for (const [key, value] of Object.entries(nextFilters)) {
        if (value === undefined || value === "") {
          continue;
        }
        next.set(key, value);
      }
      setDetailAddress(next, options?.details ?? filters.details);

      if (!options?.preservePage) {
        next.delete("page");
      }

      replaceParams(next);
    },
    [activeTab, filters, replaceParams]
  );

  // `type=event` only names the Events tab, so it is not a filter of its own.
  // A page past the last one is not "nothing yet" either.
  const hasActiveFilters = Boolean(
    filters.page > 1 ||
    filters.query ||
    filters.category ||
    filters.province ||
    filters.city ||
    filters.businessId ||
    filters.organisation ||
    filters.eventState ||
    filters.subcategory ||
    filters.eventType ||
    Object.keys(filters.details).length > 0
  );

  const cities = filters.province ? getCitiesForProvince(filters.province) : [];
  const clearQueryFilter = () => {
    updateFilters({ q: undefined });
  };

  const clearAllFilters = () => {
    const params = new URLSearchParams();
    if (activeTab !== "all") params.set("tab", activeTab);
    if (activeTab === "events") params.set("type", "event");
    replaceParams(params);
  };

  const handleTypeChange = useCallback(
    (value: PromotionFilterType | undefined) => {
      updateFilters({
        type: value,
        event_state: value === "event" ? filters.eventState : undefined,
      });
    },
    [filters.eventState, updateFilters]
  );

  const handleProvinceChange = useCallback(
    (value: string | undefined) => {
      updateFilters({
        province: value,
        city: undefined,
      });
    },
    [updateFilters]
  );

  const handleEventStateChange = useCallback(
    (value: PromotionEventState | undefined) => {
      updateFilters({
        type: value ? "event" : filters.type,
        event_state: value,
      });
    },
    [filters.type, updateFilters]
  );

  const handleSubcategoryChange = useCallback(
    (value: string | undefined) => {
      // The new category keeps the details it asks for too.
      updateFilters(
        { subcategory: value },
        { details: detailFilterValues("tourism", value, filters.details) }
      );
    },
    [filters.details, updateFilters]
  );

  const handleDetailChange = useCallback(
    (key: string, value: string | undefined) => {
      if (activeTab === "all") return;
      const { [key]: _replaced, ...details } = filters.details;
      if (value) details[key] = value;
      updateFilters({}, { details: detailFilterValues(activeTab, filters.subcategory, details) });
    },
    [activeTab, filters.details, filters.subcategory, updateFilters]
  );

  const handleEventTypeChange = useCallback(
    (value: string | undefined) => {
      updateFilters({ event_type: value });
    },
    [updateFilters]
  );

  const switchTab = useCallback(
    (tab: ActiveTab) => {
      // A category belongs to one tab, so it resets; the search, sponsor and place carry over.
      const next = new URLSearchParams();
      if (tab !== "all") next.set("tab", tab);
      if (tab === "events") next.set("type", "event");
      if (filters.query) next.set("q", filters.query);
      if (filters.organisation) next.set("org", filters.organisation);
      if (filters.province) next.set("province", filters.province);
      if (filters.city) next.set("city", filters.city);
      replaceParams(next);
    },
    [filters.query, filters.organisation, filters.province, filters.city, replaceParams]
  );

  /* ── Tabs keyboard support (roving tabindex, arrow keys) ── */
  const tabRefs = useRef<Partial<Record<ActiveTab, HTMLButtonElement | null>>>({});
  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = TAB_ORDER.indexOf(activeTab);
    let target: ActiveTab | null = null;
    if (event.key === "ArrowRight") {
      target = TAB_ORDER[(index + 1) % TAB_ORDER.length];
    } else if (event.key === "ArrowLeft") {
      target = TAB_ORDER[(index - 1 + TAB_ORDER.length) % TAB_ORDER.length];
    } else if (event.key === "Home") {
      target = TAB_ORDER[0];
    } else if (event.key === "End") {
      target = TAB_ORDER[TAB_ORDER.length - 1];
    }
    if (!target) return;
    event.preventDefault();
    tabRefs.current[target]?.focus();
    if (target !== activeTab) switchTab(target);
  };

  // Lets the desktop post viewer continue through this exact list and page.
  const [feedSource, setFeedSource] = useState<string | null>(null);

  /* ── Data fetching ── */
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function loadData() {
      setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams();
        if (filters.query) params.set("q", filters.query);
        if (filters.province) params.set("province", filters.province);
        if (filters.city) params.set("city", filters.city);
        if (filters.organisation) params.set("org", filters.organisation);
        params.set("page", String(filters.page));
        params.set("limit", activeTab === "all" ? String(MIXED_FEED_LIMIT) : "24");

        const tourismParams = new URLSearchParams(params);
        tourismParams.set("category", "tourism_hospitality");
        if (activeTab === "tourism" && filters.subcategory) {
          tourismParams.set("subcategory", filters.subcategory);
          setDetailAddress(tourismParams, filters.details);
        }

        const eventParams = new URLSearchParams(params);
        eventParams.set("type", "event");
        if (activeTab === "events") {
          if (filters.eventType) eventParams.set("event_type", filters.eventType);
          if (filters.eventState) eventParams.set("event_state", filters.eventState);
          setDetailAddress(eventParams, filters.details);
        }

        // A non-JSON error page (e.g. a 502) must not surface as a parser error.
        const loadTourism = async () => {
          const res = await fetch(`/api/businesses?${tourismParams.toString()}`, {
            cache: "no-store",
            signal,
          });
          const payload = (await res.json().catch(() => null)) as BusinessesResponse | null;
          return { ok: res.ok && Array.isArray(payload?.businesses), payload: payload ?? {} };
        };
        const loadEvents = async () => {
          const res = await fetch(`/api/promotions?${eventParams.toString()}`, {
            cache: "no-store",
            signal,
          });
          const payload = (await res.json().catch(() => null)) as PromotionsResponse | null;
          return {
            ok:
              res.ok &&
              Array.isArray(payload?.promotions) &&
              (payload.businesses == null || Array.isArray(payload.businesses)),
            payload: payload ?? {},
          };
        };

        const [tourismResult, eventsResult] = await Promise.all([
          activeTab === "events" ? null : loadTourism(),
          activeTab === "tourism" ? null : loadEvents(),
        ]);

        if (signal.aborted) return;

        setTourismResponse(
          tourismResult?.ok
            ? tourismResult.payload
            : { businesses: [], total: 0, page: 1, limit: 24 }
        );
        setEventsResponse(
          eventsResult?.ok
            ? eventsResult.payload
            : {
                promotions: [],
                accountProfiles: [],
                sellers: [],
                businesses: [],
                total: 0,
                page: 1,
                limit: 24,
              }
        );
        if (tourismResult && !tourismResult.ok) {
          setError("Failed to load tourism businesses.");
        } else if (eventsResult && !eventsResult.ok) {
          setError("Failed to load events.");
        }

        // The desktop viewer continues through one feed: from the mixed view, a post
        // is followed by more of its own kind.
        if (activeTab === "tourism" && tourismResult?.ok) {
          setFeedSource(
            sourceFor(
              "/api/businesses",
              "Tourism stays and places",
              tourismParams,
              tourismResult.payload.total
            )
          );
        } else if (activeTab === "events" && eventsResult?.ok) {
          setFeedSource(
            sourceFor("/api/promotions", "Events", eventParams, eventsResult.payload.total)
          );
        } else {
          setFeedSource(null);
        }

        setLoading(false);
      } catch (loadError) {
        if (signal.aborted) return;
        log.error("Tourism & Events fetch threw", {
          message: loadError instanceof Error ? loadError.message : String(loadError),
        });
        setError("We couldn't load this right now. Please check your connection and try again.");
        setLoading(false);
      }
    }

    void loadData();

    return () => controller.abort();
  }, [activeTab, filters, reloadToken]);

  /* ── Events data maps ── */
  const businessMap = useMemo(
    () =>
      new Map(
        (eventsResponse.businesses ?? []).map((business) => [business.id, business.business_name])
      ),
    [eventsResponse.businesses]
  );
  const businessLogoMap = useMemo(
    () =>
      new Map(
        (eventsResponse.businesses ?? []).map((business) => [
          business.id,
          business.logo_url as string | null,
        ])
      ),
    [eventsResponse.businesses]
  );

  /* ── Pagination ── */
  const tourismTotal = activeTab === "events" ? 0 : (tourismResponse.total ?? 0);
  const eventsTotal = activeTab === "tourism" ? 0 : (eventsResponse.total ?? 0);
  const total = tourismTotal + eventsTotal;
  const page =
    (activeTab === "events" ? eventsResponse.page : tourismResponse.page) ?? filters.page;
  const tourismLimit = tourismResponse.limit ?? 24;
  const eventsLimit = eventsResponse.limit ?? 24;
  const tourismPages = searchPagination(tourismTotal, tourismLimit);
  const eventPages = searchPagination(eventsTotal, eventsLimit);
  const totalPages = Math.max(1, tourismPages.totalPages, eventPages.totalPages);
  // When either feed goes deeper than the page links, the results they reach.
  const limitedTo =
    tourismPages.limitedTo === null && eventPages.limitedTo === null
      ? null
      : Math.min(tourismTotal, totalPages * tourismLimit) +
        Math.min(eventsTotal, totalPages * eventsLimit);

  /* ── Tourism data ── */
  const tourismBusinesses = activeTab === "events" ? [] : (tourismResponse.businesses ?? []);

  /* ── Events data ── */
  const promotions = activeTab === "tourism" ? [] : (eventsResponse.promotions ?? []);
  const now = new Date();

  /* ── Grid items: the mixed view alternates a stay/place with an event ── */
  const gridItems: Array<
    { kind: "tourism"; business: BusinessRow } | { kind: "event"; promotion: PromotionRow }
  > = [];
  for (let i = 0; i < Math.max(tourismBusinesses.length, promotions.length); i++) {
    if (i < tourismBusinesses.length) {
      gridItems.push({ kind: "tourism", business: tourismBusinesses[i] });
    }
    if (i < promotions.length) gridItems.push({ kind: "event", promotion: promotions[i] });
  }
  const filterPanelProps = {
    filters,
    activeTab,
    cities,
    businessMap,
    onSectionChange: switchTab,
    onTypeChange: handleTypeChange,
    onCategoryChange: (value: string | undefined) => updateFilters({ category: value }),
    onSubcategoryChange: handleSubcategoryChange,
    onEventTypeChange: handleEventTypeChange,
    onProvinceChange: handleProvinceChange,
    onCityChange: (value: string | undefined) => updateFilters({ city: value }),
    onEventStateChange: handleEventStateChange,
    onClearQuery: clearQueryFilter,
    onClearAll: clearAllFilters,
    onBusinessClear: () => updateFilters({ business_id: undefined }),
    onOrganisationChange: (value: string | undefined) => updateFilters({ org: value }),
    onDetailChange: handleDetailChange,
  };
  // With the detail filters the panel can be taller than the screen.
  const longPanel = activeTab === "events" || Boolean(filters.subcategory);

  // The grid is rendered only when it has results, so aria-controls must never
  // point at a panel that is not in the DOM.
  const activePanelRendered = !loading && !error && gridItems.length > 0;
  const panelId = `tab-panel-${activeTab}`;

  const tabBaseClasses =
    "inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
  const allTabActiveClasses =
    "border-primary/40 bg-primary/10 text-link dark:border-primary/60 dark:bg-muted";
  const tourismTabActiveClasses =
    "border-teal-300 bg-teal-50 text-teal-800 dark:border-teal-700 dark:bg-teal-950 dark:text-teal-200";
  const inactiveTabClasses = "border-transparent text-muted-foreground hover:bg-muted/60";
  const eventTabActiveClasses =
    "border-amber-500 bg-amber-500 text-amber-950 shadow-sm shadow-amber-500/30 hover:bg-amber-600 dark:border-amber-400 dark:bg-amber-400 dark:text-amber-950";
  // Only the chosen tab is coloured, so no other tab can look chosen.
  const activeTabClasses: Record<ActiveTab, string> = {
    all: allTabActiveClasses,
    tourism: tourismTabActiveClasses,
    events: eventTabActiveClasses,
  };
  const tabIcons = { all: LayoutGrid, tourism: TreePalm, events: CalendarDays } as const;
  const tabLabels = { all: "All", tourism: "Tourism", events: "Events" } as const;

  const loadingLabel =
    activeTab === "all"
      ? "Loading stays, places and events…"
      : activeTab === "tourism"
        ? "Loading stays and places…"
        : "Loading events…";
  const resultNoun =
    activeTab === "all"
      ? `listing${total === 1 ? "" : "s"}`
      : activeTab === "tourism"
        ? `tourism business${total === 1 ? "" : "es"}`
        : `event${total === 1 ? "" : "s"}`;
  const EmptyIcon = activeTab === "events" ? CalendarDays : TreePalm;
  // With no filter set the area is simply empty: say so instead of blaming filters.
  const emptyTitles = hasActiveFilters
    ? {
        all: "Nothing matches your filters",
        tourism: "No stays or places match your filters",
        events: "No events match your filters",
      }
    : { all: "No stays or events yet", tourism: "No stays or places yet", events: "No events yet" };
  const emptyTitle = emptyTitles[activeTab];

  return (
    <div
      id={CATEGORY_LISTINGS_ID}
      className="container-page scroll-mt-36 py-8 space-y-7 lg:scroll-mt-24 lg:py-10"
    >
      <PageHeader
        title="Tourism & Events"
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Tourism & Events" }]}
      >
        <Button asChild size="sm" variant="outline" className="h-11 gap-1 elev-xs hover:elev-sm">
          <Link href={createHref}>
            {createLabel}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </Button>
      </PageHeader>

      {/* ── Tab Switcher ── */}
      <div
        role="tablist"
        aria-label="Tourism & Events sections"
        className="flex items-center gap-1.5 rounded-[1.25rem] border border-border/70 bg-background/95 p-1.5 elev-sm"
      >
        {TAB_ORDER.map((tab) => {
          const selected = tab === activeTab;
          const Icon = tabIcons[tab];
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              onKeyDown={handleTabKeyDown}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              ref={(node) => {
                tabRefs.current[tab] = node;
              }}
              id={`tab-${tab}`}
              aria-controls={selected && activePanelRendered ? panelId : undefined}
              className={cn(tabBaseClasses, selected ? activeTabClasses[tab] : inactiveTabClasses)}
              onClick={() => switchTab(tab)}
            >
              <Icon className="h-4 w-4" />
              {tabLabels[tab]}
            </button>
          );
        })}
      </div>

      {/* Mobile filter drawer (FAB visible < lg only) */}
      <PromotionFilterDrawer {...filterPanelProps} />

      <div className="lg:flex lg:gap-8">
        <aside className="hidden w-72 shrink-0 lg:block">
          <div
            className={cn(
              "sticky top-24 space-y-4",
              longPanel && "max-h-[calc(100vh-7rem)] overflow-y-auto pr-1 scrollbar-thin"
            )}
          >
            <PromotionFilterPanel {...filterPanelProps} />
          </div>
        </aside>

        <div className="min-w-0 flex-1 space-y-6">
          {/* ── Results Count ── */}
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted-foreground" aria-live="polite" role="status">
              {loading ? (
                loadingLabel
              ) : error ? null : (
                <>
                  <span className="font-medium text-foreground">{total}</span> {resultNoun} found
                </>
              )}
            </p>
          </div>

          {/* ── Grid / Loading / Error / Empty ── */}
          {loading ? (
            <div data-testid="promotions-grid-loading">
              <ListingGridSkeleton />
            </div>
          ) : error ? (
            <GridStateMessage
              tone="teal"
              state="error"
              title={
                activeTab === "all"
                  ? "Unable to load tourism and events"
                  : activeTab === "tourism"
                    ? "Unable to load tourism businesses"
                    : "Unable to load events"
              }
              body={error}
              icon={<TreePalm className="h-7 w-7 text-teal-600 dark:text-teal-300" />}
              testId="promotions-grid-empty"
            >
              <Button variant="outline" onClick={() => setReloadToken((token) => token + 1)}>
                Retry
              </Button>
            </GridStateMessage>
          ) : gridItems.length === 0 ? (
            <GridStateMessage
              tone="teal"
              state={hasActiveFilters ? "filtered-empty" : "empty"}
              title={emptyTitle}
              body={
                hasActiveFilters
                  ? "Try broadening the filters or clearing a location or detail filter."
                  : "Be the first ID-reviewed host to list on Tourism & Events."
              }
              icon={<EmptyIcon className="h-7 w-7 text-teal-600 dark:text-teal-300" />}
              testId="promotions-grid-empty"
            >
              <Button asChild size="sm" className="h-11 gap-1">
                <Link href={createHref}>
                  {createLabel}
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
              {hasActiveFilters ? (
                <Button variant="outline" size="sm" className="h-11" onClick={clearAllFilters}>
                  Clear all filters
                </Button>
              ) : null}
            </GridStateMessage>
          ) : (
            <>
              <AnalyticsImpressions
                items={gridItems.map((item) =>
                  item.kind === "tourism"
                    ? { table: "businesses" as const, id: item.business.id }
                    : { table: "promotions" as const, id: item.promotion.id }
                )}
                surface="tourism_list"
              />
              <div
                id={panelId}
                role="tabpanel"
                data-feed-source={feedSource ?? undefined}
                aria-labelledby={`tab-${activeTab}`}
                className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 lg:gap-5 xl:gap-6"
              >
                {gridItems.map((item, index) => {
                  if (item.kind === "tourism") {
                    return (
                      <BusinessCardGridItem
                        key={`tourism-${item.business.id}`}
                        business={item.business}
                        index={index}
                      />
                    );
                  }

                  const promotion = item.promotion;
                  const accountProfile = promotion.account_profile;
                  const businessName = promotion.business_id
                    ? businessMap.get(promotion.business_id)
                    : undefined;
                  const businessLogo = promotion.business_id
                    ? businessLogoMap.get(promotion.business_id)
                    : undefined;
                  const isBoosted = promotion.boost_until
                    ? new Date(promotion.boost_until) > now
                    : false;
                  const isFeatured = promotion.featured_until
                    ? new Date(promotion.featured_until) > now
                    : false;

                  return (
                    <div
                      key={`event-${promotion.id}`}
                      className="content-auto motion-safe:animate-in motion-safe:fade-in motion-safe:fill-mode-both [animation-duration:400ms] sm:slide-in-from-bottom-2"
                      style={{ animationDelay: `${Math.min(index * 50, 400)}ms` }}
                    >
                      <PromotionCard
                        id={promotion.id}
                        title={promotion.title}
                        price={promotion.price_cents}
                        negotiable={promotion.price_negotiable}
                        imageUrl={promotion.videos?.[0] || promotion.photos?.[0]}
                        posterUrl={promotion.video_thumbnail || promotion.photos?.[0] || undefined}
                        isVideo={Boolean(promotion.videos?.[0])}
                        categoryLabel={getPromotionCategoryDisplayLabel(
                          promotion.category_key,
                          promotion.category
                        )}
                        province={promotion.location_province}
                        city={promotion.location_city}
                        promotionType={promotion.promotion_type}
                        createdAt={promotion.created_at}
                        ownerName={accountProfile?.display_name}
                        viewCount={promotion.view_count}
                        boosted={isBoosted}
                        featured={isFeatured}
                        startDate={promotion.start_date}
                        endDate={promotion.end_date}
                        businessName={businessName}
                        logoUrl={promotion.logo_url || businessLogo}
                        focalX={promotion.focal_x}
                        focalY={promotion.focal_y}
                        mediaWidth={promotion.media_width}
                        mediaHeight={promotion.media_height}
                      />
                    </div>
                  );
                })}
              </div>

              {totalPages > 1 && (
                <MarketplacePaginationControls
                  page={page}
                  totalPages={totalPages}
                  limitedTo={limitedTo}
                  onPageChange={(p) => {
                    triggerHaptic("light");
                    updateFilters({ page: String(p) }, { preservePage: true });
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
