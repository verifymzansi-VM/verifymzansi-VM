"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

export interface FilterOrganisation {
  slug: string;
  name: string;
}

const DESKTOP_QUERY = "(min-width: 1024px)";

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
 * demand. Shared by the desktop sidebar and the mobile filter drawer so both
 * offer the same list.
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
  const [organisations, setOrganisations] = useState<FilterOrganisation[]>([]);

  const active = enabled && (!desktopOnly || isDesktop);
  useEffect(() => {
    if (!active || organisations.length > 0) return;
    const controller = new AbortController();
    fetch("/api/organisations/search?purpose=filter", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : { organisations: [] }))
      .then((data: { organisations?: FilterOrganisation[] }) =>
        setOrganisations((data.organisations ?? []).map(({ slug, name }) => ({ slug, name })))
      )
      .catch(() => undefined);
    return () => controller.abort();
  }, [active, organisations.length]);
  return organisations;
}
