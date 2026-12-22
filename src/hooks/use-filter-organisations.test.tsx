import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetFilterOrganisationsCache,
  seedFilterOrganisations,
  useFilterOrganisations,
} from "./use-filter-organisations";

describe("useFilterOrganisations", () => {
  beforeEach(() => {
    resetFilterOrganisationsCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetFilterOrganisationsCache();
  });

  it("caches an empty directory response across mounts without re-fetching", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ organisations: [] }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const first = renderHook(() => useFilterOrganisations(true));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(first.result.current).toEqual([]);
    first.unmount();

    const second = renderHook(() => useFilterOrganisations(true));
    expect(second.result.current).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("deduplicates concurrent mounts into one network request", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ organisations: [{ slug: "acme", name: "Acme Chamber" }] }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const a = renderHook(() => useFilterOrganisations(true));
    const b = renderHook(() => useFilterOrganisations(true));

    await waitFor(() => expect(a.result.current).toEqual([{ slug: "acme", name: "Acme Chamber" }]));
    await waitFor(() => expect(b.result.current).toEqual([{ slug: "acme", name: "Acme Chamber" }]));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("uses server-seeded entries without calling fetch", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    seedFilterOrganisations([{ slug: "seed-org", name: "Seed Org" }]);
    const { result } = renderHook(() => useFilterOrganisations(true));

    expect(result.current).toEqual([{ slug: "seed-org", name: "Seed Org" }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
