"use client";

import { useEffect, useState, useCallback, useTransition, useRef } from "react";
import { AnalyticsImpressions } from "@/components/analytics/analytics-impressions";
import { ListingCard } from "@/components/listings/listing-card";
import { ListingCardList } from "@/components/listings/listing-card-list";
import type { ListingCondition } from "@/types/enums";
import { useMarketplaceStore } from "@/stores";
import { ListingGridSkeleton } from "@/components/listings/listing-skeleton";
import { GridStateMessage } from "@/components/listings/grid-state-message";
import { Plus, LayoutGrid, List } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarketplacePaginationControls } from "@/components/listings/marketplace-pagination-controls";
import { searchLastPage, searchPagination } from "@/lib/foundation/search-depth";
import Link from "next/link";
import { CATEGORIES } from "@/lib/constants/categories";
import { createLogger } from "@/lib/utils/logger";
import { triggerHaptic } from "@/lib/utils/haptics";
import { serializeMarketplaceFiltersToSearchParams } from "@/lib/utils/marketplace-query";
import { feedSourceAttribute } from "@/lib/feed/session";

const PAGE_SIZE = 24;
const log = createLogger("MzansiMarketGrid");

interface ListingRow {
  id: string;
  title: string;
  description: string | null;
  price_cents: number | null;
  price_mode?: string | null;
  price_negotiable: boolean;
  location_province: string;
  location_city: string;
  category: string;
  condition: ListingCondition | null;
  attributes: Record<string, unknown>;
  created_at: string;
  photos: string[];
  videos: string[];
  video_thumbnail: string | null;
  logo_url: string | null;
  boost_until: string | null;
  featured: boolean;
  featured_until?: string | null;
  seller: SellerRow | null;
  focal_x: number | null;
  focal_y: number | null;
  media_width: number | null;
  media_height: number | null;
  view_count?: number | null;
  like_count?: number | null;
  viewer_has_liked?: boolean;
}

interface SellerRow {
  display_name: string;
  account_verification_status: string;
}

interface ListingsResponse {
  listings?: ListingRow[];
  total?: number;
  page?: number;
  limit?: number;
  error?: string;
  code?: string;
  detail?: string;
}

interface GridFetchError {
  title: string;
  body: string;
  code?: string;
}

type ViewMode = "grid" | "list";

const STAGGER_DELAY_CLASSES = [
  "[animation-delay:0ms]",
  "[animation-delay:50ms]",
  "[animation-delay:100ms]",
  "[animation-delay:150ms]",
  "[animation-delay:200ms]",
  "[animation-delay:250ms]",
  "[animation-delay:300ms]",
  "[animation-delay:350ms]",
  "[animation-delay:400ms]",
] as const;

function getStaggerDelayClass(index: number) {
  return STAGGER_DELAY_CLASSES[Math.min(index, STAGGER_DELAY_CLASSES.length - 1)];
}

function getListingCardProps(listing: ListingRow) {
  const videoUrl = listing.videos?.[0];
  const seller = listing.seller;

  return {
    id: listing.id,
    title: listing.title,
    price: listing.price_cents ?? 0,
    priceMode: listing.price_mode,
    negotiable: listing.price_negotiable,
    imageUrl: videoUrl || listing.photos?.[0],
    posterUrl: listing.video_thumbnail || listing.photos?.[0] || undefined,
    isVideo: Boolean(videoUrl),
    logoUrl: listing.logo_url,
    province: listing.location_province,
    city: listing.location_city,
    category: listing.category,
    attributes: listing.attributes,
    condition: listing.condition ?? undefined,
    createdAt: listing.created_at,
    ownerName: seller?.display_name,
    boosted: listing.boost_until ? new Date(listing.boost_until) > new Date() : false,
    // The stored flag stays true after the paid window ends; trust the date.
    featured:
      listing.featured_until !== undefined
        ? Boolean(listing.featured_until && new Date(listing.featured_until) > new Date())
        : listing.featured,
    focalX: listing.focal_x,
    focalY: listing.focal_y,
    mediaWidth: listing.media_width,
    mediaHeight: listing.media_height,
    viewCount: listing.view_count ?? undefined,
  };
}

export function MzansiMarketGrid() {
  const { filters, page, setPage, setFilter, resetFilters } = useMarketplaceStore();
  const [listings, setListings] = useState<ListingRow[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<GridFetchError | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  // Lets the desktop post viewer continue through this exact list and page.
  const [feedSource, setFeedSource] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const fetchGenRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const lastFetchedQueryRef = useRef<string | null>(null);

  const buildQueryParams = useCallback(() => {
    const params = serializeMarketplaceFiltersToSearchParams(
      {
        category: filters.category,
        query: filters.query,
        province: filters.province,
        city: filters.city,
        condition: filters.condition,
        sort: filters.sort,
        priceMin: filters.priceMin,
        priceMax: filters.priceMax,
        attributes: filters.attributes,
      },
      page
    );
    params.set("limit", String(PAGE_SIZE));
    return params;
  }, [filters, page]);

  const queryString = buildQueryParams().toString();

  const fetchListings = useCallback(
    async (gen: number, options?: { force?: boolean }) => {
      const params = buildQueryParams();
      const nextQuery = params.toString();
      if (!options?.force && lastFetchedQueryRef.current === nextQuery) {
        return;
      }
      lastFetchedQueryRef.current = nextQuery;

      // Abort any in-flight request
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);

      try {
        const response = await fetch(`/api/listings?${nextQuery}`, {
          signal: controller.signal,
        });
        const payload = (await response.json()) as ListingsResponse;

        if (gen !== fetchGenRef.current) return;

        if (!response.ok) {
          lastFetchedQueryRef.current = null;
          const nextError =
            payload.code === "PGRST205"
              ? {
                  title: payload.error || "Listings are taking a moment",
                  body:
                    payload.detail ||
                    "Listings are taking a moment to load. Please refresh in a few seconds.",
                  code: payload.code,
                }
              : {
                  title: "Unable to load listings",
                  body: payload.error || "We could not fetch listings right now. Please try again.",
                  code: payload.code,
                };

          if (payload.code === "PGRST205") {
            log.warn("Listing fetch schema cache unavailable", {
              status: response.status,
              code: payload.code,
            });
          } else {
            log.error("Listing fetch error", {
              status: response.status,
              message: nextError.body,
              code: payload.code,
            });
          }

          setFetchError(nextError);
          setListings([]);
          setTotalCount(0);
          setLoading(false);
          return;
        }

        setFetchError(null);
        const sourceParams = new URLSearchParams(params);
        sourceParams.delete("page");
        sourceParams.delete("limit");
        setFeedSource(
          feedSourceAttribute({
            kind: "list",
            label:
              CATEGORIES.find((category) => category.value === filters.category)?.label ??
              "Mzansi Market",
            api: "/api/listings",
            params: sourceParams.toString(),
            page,
            pageSize: PAGE_SIZE,
            total: payload.total ?? undefined,
          })
        );
        setListings(payload.listings ?? []);
        setTotalCount(payload.total ?? 0);
        setLoading(false);
      } catch (error) {
        if (gen !== fetchGenRef.current) return;

        lastFetchedQueryRef.current = null;
        const message = error instanceof Error ? error.message : "Failed to load listings.";
        log.error("Listing fetch threw", { message });
        setFetchError({
          title: "Unable to load listings",
          body: "We could not fetch listings right now. Please try again.",
        });
        setListings([]);
        setTotalCount(0);
        setLoading(false);
      }
    },
    [buildQueryParams, filters.category, page]
  );

  const hasMountedRef = useRef(false);

  useEffect(() => {
    if (lastFetchedQueryRef.current === queryString) return;
    const gen = ++fetchGenRef.current;
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      const hasUrlParams = typeof window !== "undefined" && window.location.search.length > 1;
      if (!hasUrlParams) {
        startTransition(() => {
          void fetchListings(gen);
        });
        return;
      }
      const initialTimer = setTimeout(() => {
        startTransition(() => {
          void fetchListings(gen);
        });
      }, 0);
      return () => clearTimeout(initialTimer);
    }

    const timeout = setTimeout(() => {
      startTransition(() => {
        void fetchListings(gen);
      });
    }, 300);

    return () => clearTimeout(timeout);
  }, [fetchListings, queryString]);

  const activeFilterCount = [
    filters.category,
    filters.province,
    filters.city,
    filters.priceMin,
    filters.priceMax,
    filters.condition,
    filters.query,
    ...Object.values(filters.attributes).filter((value) => value !== undefined && value !== ""),
  ].filter(Boolean).length;

  if (loading) {
    return (
      <div data-testid="mzansi-market-grid-loading">
        <ListingGridSkeleton />
      </div>
    );
  }

  if (listings.length === 0) {
    const hasFilters = activeFilterCount > 0 && !fetchError;
    const hasQueryError = Boolean(fetchError);
    const gridState: "error" | "filtered-empty" | "empty" = hasQueryError
      ? "error"
      : hasFilters
        ? "filtered-empty"
        : "empty";
    const emptyTitle = fetchError?.title
      ? fetchError.title
      : hasFilters
        ? "No listings match your filters"
        : "No listings yet";
    const emptyBody = fetchError?.body
      ? fetchError.body
      : hasFilters
        ? "Change your search or clear your filters to see more."
        : "Be the first ID-reviewed seller to post on Mzansi Market.";
    const suggestedCats = CATEGORIES.slice(0, 4);

    return (
      <GridStateMessage
        tone="green"
        state={gridState}
        title={emptyTitle}
        body={emptyBody}
        errorCode={fetchError?.code}
        testId="mzansi-market-grid-empty"
      >
        {hasFilters && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="mr-1 text-xs text-muted-foreground">Try:</span>
            {suggestedCats.map((cat) => {
              const Icon = cat.icon;
              return (
                <button
                  key={cat.value}
                  type="button"
                  className="inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-full border border-transparent bg-secondary px-2.5 py-0.5 text-xs font-semibold text-secondary-foreground transition-colors hover:bg-brand-green/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  onClick={() => {
                    resetFilters();
                    setFilter("category", cat.value);
                  }}
                >
                  <Icon className="h-3 w-3" />
                  {cat.label}
                </button>
              );
            })}
          </div>
        )}

        {hasQueryError && (
          <Button
            variant="outline"
            onClick={() =>
              startTransition(() => {
                const gen = ++fetchGenRef.current;
                void fetchListings(gen, { force: true });
              })
            }
          >
            Retry
          </Button>
        )}

        {hasFilters && (
          <Button variant="outline" onClick={resetFilters}>
            Clear filters
          </Button>
        )}

        {!hasFilters && !hasQueryError && (
          <Button asChild size="lg">
            <Link href="/post/create">
              <Plus className="mr-1.5 h-4 w-4" />
              Post a listing
            </Link>
          </Button>
        )}
      </GridStateMessage>
    );
  }

  const { totalPages, limitedTo } = searchPagination(totalCount, PAGE_SIZE);
  // A deeper page number (a typed ?page=150) is served as the last page.
  const shownPage = Math.min(page, searchLastPage(PAGE_SIZE));

  return (
    <div className="space-y-6" data-testid="mzansi-market-grid-ready">
      <AnalyticsImpressions
        items={listings.map((listing) => ({ table: "listings" as const, id: listing.id }))}
        surface="market_list"
      />
      {/* On phones and tablets the filter tab rests on the right wall: stay clear of it. */}
      <div className="flex items-center justify-between pr-4 lg:pr-0">
        <p className="text-sm text-muted-foreground" aria-live="polite" role="status">
          <span className="font-medium text-foreground">{totalCount}</span> listing
          {totalCount !== 1 ? "s" : ""} found
          {activeFilterCount > 0 && (
            <span className="ml-1.5">
              · <span className="text-brand-green font-medium">{activeFilterCount}</span> filter
              {activeFilterCount !== 1 ? "s" : ""} active
            </span>
          )}
        </p>

        {/* View mode toggle — segmented control */}
        <div className="flex items-center rounded-full border border-border/70 bg-muted/50 p-1 gap-1 shadow-inner">
          <button
            type="button"
            onClick={() => setViewMode("grid")}
            className={`flex h-11 w-11 items-center lg:h-8 lg:w-8 justify-center rounded-full transition-all duration-200 ${
              viewMode === "grid"
                ? "bg-background text-brand-green shadow-sm ring-1 ring-black/5"
                : "text-muted-foreground hover:text-foreground"
            }`}
            aria-label="Grid view"
            aria-pressed={viewMode === "grid"}
          >
            <LayoutGrid className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode("list")}
            className={`flex h-11 w-11 items-center lg:h-8 lg:w-8 justify-center rounded-full transition-all duration-200 ${
              viewMode === "list"
                ? "bg-background text-brand-green shadow-sm ring-1 ring-black/5"
                : "text-muted-foreground hover:text-foreground"
            }`}
            aria-label="List view"
            aria-pressed={viewMode === "list"}
          >
            <List className="h-4 w-4" />
          </button>
        </div>
      </div>

      {viewMode === "grid" ? (
        <div
          className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 lg:gap-5 xl:gap-6"
          data-feed-source={feedSource ?? undefined}
        >
          {listings.map((listing, index) => {
            const cardProps = getListingCardProps(listing);

            return (
              <div
                key={listing.id}
                className={`content-auto animate-in fade-in fill-mode-both [animation-duration:400ms] sm:slide-in-from-bottom-2 ${getStaggerDelayClass(index)}`}
              >
                <ListingCard {...cardProps} />
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col gap-3" data-feed-source={feedSource ?? undefined}>
          {listings.map((listing, index) => {
            const cardProps = getListingCardProps(listing);

            return (
              <div
                key={listing.id}
                className={`animate-in fade-in slide-in-from-bottom-2 fill-mode-both [animation-duration:400ms] ${getStaggerDelayClass(index)}`}
              >
                <ListingCardList
                  {...cardProps}
                  likeCount={
                    typeof listing.like_count === "number" ? listing.like_count : undefined
                  }
                  viewerHasLiked={listing.viewer_has_liked ?? false}
                />
              </div>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <MarketplacePaginationControls
          page={shownPage}
          totalPages={totalPages}
          limitedTo={limitedTo}
          onPageChange={(nextPage) => {
            triggerHaptic("light");
            setPage(nextPage);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
      )}
    </div>
  );
}
