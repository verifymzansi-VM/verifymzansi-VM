"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMarketplaceStore, type MarketplaceFilters } from "@/stores";
import type { MarketplaceArea } from "@/types/enums";

type SearchParamsLike = Pick<URLSearchParams, "get" | "forEach">;

/**
 * Keeps the filter store and the address in step, in both directions,
 * without the two feeding each other:
 * - An address the hook did not write (a category chip, a link, back or
 *   forward) is loaded into the store. In that same pass the store still
 *   holds the previous filters, so nothing is written back: writing them would
 *   undo the new address and the next pass would undo that, again and again.
 * - An address the hook wrote itself is not loaded back when it arrives:
 *   after a quick second change it is already out of date.
 */
export function useMarketplaceUrlFilterSync<TParsed extends { page: number }>({
  area,
  parseSearchParams,
  getHydrationFilters,
  serializeFilters,
}: {
  area: MarketplaceArea;
  parseSearchParams: (searchParams: SearchParamsLike) => TParsed;
  getHydrationFilters: (parsed: TParsed) => Partial<MarketplaceFilters>;
  serializeFilters: (filters: MarketplaceFilters, page: number) => URLSearchParams;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamKey = searchParams.toString();
  const hydrateFilters = useMarketplaceStore((state) => state.hydrateFilters);
  const filters = useMarketplaceStore((state) => state.filters);
  const page = useMarketplaceStore((state) => state.page);
  const hasHydratedRef = useRef(false);
  const pendingHydrationKeyRef = useRef<string | null>(null);
  // Addresses this hook asked for that have not arrived yet, oldest first.
  const ownWritesRef = useRef<string[]>([]);

  useEffect(() => {
    const ownWrites = ownWritesRef.current;
    const own = ownWrites.indexOf(searchParamKey);
    if (own !== -1 && hasHydratedRef.current) {
      ownWritesRef.current = ownWrites.slice(own + 1);
      return;
    }
    ownWritesRef.current = [];
    const parsed = parseSearchParams(searchParams);

    hydrateFilters(area, getHydrationFilters(parsed), parsed.page);
    hasHydratedRef.current = true;
    pendingHydrationKeyRef.current = searchParamKey;
  }, [area, getHydrationFilters, hydrateFilters, parseSearchParams, searchParamKey, searchParams]);

  useEffect(() => {
    if (!hasHydratedRef.current) return;
    // The store was just loaded from this address; `filters` here are still
    // the ones from before it. The next pass sees the loaded filters.
    if (pendingHydrationKeyRef.current === searchParamKey) {
      pendingHydrationKeyRef.current = null;
      return;
    }

    const nextParams = serializeFilters(filters, page);
    const nextKey = nextParams.toString();
    if (nextKey === searchParamKey) return;
    const ownWrites = ownWritesRef.current;
    if (ownWrites[ownWrites.length - 1] === nextKey) return;

    ownWritesRef.current = [...ownWrites, nextKey];
    router.replace(nextKey ? `${pathname}?${nextKey}` : pathname, { scroll: false });
  }, [filters, page, pathname, router, searchParamKey, serializeFilters]);
}
