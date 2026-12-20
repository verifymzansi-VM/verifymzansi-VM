"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

export interface FilterOrganisation {
  slug: string;
  name: string;
}

const DESKTOP_QUERY = "(min-width: 1024px)";
const CACHE_TTL_MS = 5 * 60 * 1000;

let cachedOrganisations: { entries: FilterOrganisation[]; fetchedAt: number } | null = null;
let inflightRequest: Promise<FilterOrganisation[]> | null = null;

function readFreshCache(): FilterOrganisation[] | null {
  if (!cachedOrganisations) return null;
  if (Date.now() - cachedOrganisations.fetchedAt >= CACHE_TTL_MS) {
    cachedOrganisations = null;
    return null;
  }
  return cachedOrganisations.entries;
}

/** Seed the shared client cache from server-rendered data (e.g. /search SSR). */
export function seedFilterOrganisations(entries: FilterOrganisation[]): void {
  cachedOrganisations = { entries, fetchedAt: Date.now() };
}

/** Test-only reset for deterministic unit tests. */
export function resetFilterOrganisationsCache(): void {
  cachedOrganisations = null;
  inflightRequest = null;
}

function fetchFilterOrganisationsOnce(): Promise<FilterOrganisation[]> {
  const cached = readFreshCache();
  if (cached) return Promise.resolve(cached);
  if (inflightRequest) return inflightRequest;

  inflightRequest = fetch("/api/organisations/search?purpose=filter")
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as { organisations?: FilterOrganisation[] };
      const entries = (data.organisations ?? []).map(({ slug, name }) => ({ slug, name }));
      cachedOrganisations = { entries, fetchedAt: Date.now() };
      return entries;
    })
    .then((entries) => entries ?? [])
    .catch(() => [])
    .finally(() => {
      inflightRequest = null;
    });

  return inflightRequest;
}

function subscribeDesktop(onChange: () => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const mql = window.matchMedia(DESKTOP_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}

function getDesktopSnapshot() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(DESKTOP_QUERY).matches;
}

function getDesktopServerSnapshot() {
  return false;
}

/**
 * Listed organisations for the "Business Sponsor" business filter, loaded on
 * demand and shared across mounts (sidebar, drawer, route transitions) via a
 * 5-minute client cache so an empty directory is not re-fetched repeatedly.
 */
export function useFilterOrganisations(
  enabled: boolean,
  options?: { desktopOnly?: boolean }
): FilterOrganisation[] {
  const desktopOnly = options?.desktopOnly ?? false;
  const isDesktop = useSyncExternalStore(
    subscribeDesktop,
    getDesktopSnapshot,
    getDesktopServerSnapshot
  );
  const cachedNow = readFreshCache();
  const [organisations, setOrganisations] = useState<FilterOrganisation[]>(() => cachedNow ?? []);

  const active = enabled && (!desktopOnly || isDesktop);
  useEffect(() => {
    if (!active || readFreshCache()) return;
    let cancelled = false;
    fetchFilterOrganisationsOnce().then((entries) => {
      if (!cancelled) setOrganisations(entries);
    });
    return () => {
      cancelled = true;
    };
  }, [active]);
  return cachedNow ?? organisations;
}
