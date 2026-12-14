import { DEFAULT_MARKET_SORT, type MarketSort } from "@/lib/utils/marketplace-query";
import { create } from "zustand";
import type {
  MarketplaceArea,
  BusinessType,
  BusinessCategory,
  ListingCondition,
} from "@/types/enums";

export interface MarketplaceFilters {
  category?: string;
  province?: string;
  city?: string;
  priceMin?: number;
  priceMax?: number;
  condition?: ListingCondition;
  sort: MarketSort;
  query?: string;
  /** Dynamic category-specific attribute filters (matches listing attributes JSON column) */
  attributes: Record<string, string | boolean | string[] | undefined>;
  /** Mzansi Business specific filters */
  businessType?: BusinessType;
  businessCategory?: BusinessCategory;
  businessSubcategory?: string;
  /** Organisation / programme slug. Optional filter; never affects ranking. */
  organisation?: string;
}

export function cloneMarketplaceFilters(
  filters: Partial<MarketplaceFilters> = {}
): MarketplaceFilters {
  const { attributes, ...rest } = filters;
  return {
    sort: DEFAULT_MARKET_SORT,
    ...rest,
    attributes: { ...(attributes ?? {}) },
  };
}

function areAttributeValuesEqual(
  a: string | boolean | string[] | undefined,
  b: string | boolean | string[] | undefined
): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return false;
}

function areMarketplaceFiltersEqual(a: MarketplaceFilters, b: MarketplaceFilters): boolean {
  if (
    a.category !== b.category ||
    a.province !== b.province ||
    a.city !== b.city ||
    a.priceMin !== b.priceMin ||
    a.priceMax !== b.priceMax ||
    a.condition !== b.condition ||
    a.sort !== b.sort ||
    a.query !== b.query ||
    a.businessType !== b.businessType ||
    a.businessCategory !== b.businessCategory ||
    a.businessSubcategory !== b.businessSubcategory ||
    a.organisation !== b.organisation
  ) {
    return false;
  }
  const aKeys = Object.keys(a.attributes).filter((k) => a.attributes[k] !== undefined);
  const bKeys = Object.keys(b.attributes).filter((k) => b.attributes[k] !== undefined);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((k) => areAttributeValuesEqual(a.attributes[k], b.attributes[k]));
}

interface MarketplaceState {
  activeArea: MarketplaceArea;
  filters: MarketplaceFilters;
  page: number;
  isSearching: boolean;

  setActiveArea: (area: MarketplaceArea) => void;
  hydrateFilters: (
    area: MarketplaceArea,
    filters: Partial<MarketplaceFilters>,
    page?: number
  ) => void;
  replaceFilters: (filters: Partial<MarketplaceFilters>, page?: number) => void;
  setFilter: <K extends keyof MarketplaceFilters>(key: K, value: MarketplaceFilters[K]) => void;
  setAttribute: (name: string, value: string | boolean | string[] | undefined) => void;
  resetFilters: () => void;
  setPage: (page: number) => void;
  setSearching: (searching: boolean) => void;
}

export const useMarketplaceStore = create<MarketplaceState>((set) => ({
  activeArea: "MZANSI_MARKET",
  filters: cloneMarketplaceFilters(),
  page: 1,
  isSearching: false,

  setActiveArea: (activeArea) => set({ activeArea, filters: cloneMarketplaceFilters(), page: 1 }),
  hydrateFilters: (activeArea, filters, page = 1) =>
    set((state) => {
      const nextFilters = cloneMarketplaceFilters(filters);
      if (
        state.activeArea === activeArea &&
        state.page === page &&
        areMarketplaceFiltersEqual(state.filters, nextFilters)
      ) {
        return state;
      }
      return {
        activeArea,
        filters: nextFilters,
        page,
      };
    }),
  replaceFilters: (filters, page = 1) =>
    set({
      filters: cloneMarketplaceFilters(filters),
      page,
    }),
  setFilter: (key, value) =>
    set((state) => {
      const next = { ...state.filters, [key]: value };
      // Clear attribute filters when category changes
      if (key === "category") {
        next.attributes = {};
      }
      // Clear subcategory when business category changes
      if (key === "businessCategory") {
        next.businessSubcategory = undefined;
      }
      // Clear city when province changes
      if (key === "province") {
        next.city = undefined;
      }
      return { filters: next, page: 1 };
    }),
  setAttribute: (name, value) =>
    set((state) => ({
      filters: {
        ...state.filters,
        attributes: { ...state.filters.attributes, [name]: value },
      },
      page: 1,
    })),
  resetFilters: () =>
    set({
      filters: cloneMarketplaceFilters(),
      page: 1,
    }),
  setPage: (page) => set({ page }),
  setSearching: (isSearching) => set({ isSearching }),
}));
