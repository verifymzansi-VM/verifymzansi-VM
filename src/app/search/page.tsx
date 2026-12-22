import type { Metadata } from "next";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import {
  SiteSearch,
  type InitialSearchAreaResult,
  type SearchAreaKey,
} from "@/components/search/site-search";
import { isSearchable, type Result } from "@/components/search/search-sources";
import { normalizeProvinceName, resolveCityName } from "@/lib/constants/sa-provinces";
import { foundationServerPublicApi } from "@/lib/foundation/server-public";
import { readRestoredCollection, type PublicCollection } from "@/lib/foundation/marketplace-read";
import { readFoundationOrganisationDirectory } from "@/lib/foundation/organisations";

const AREAS: readonly SearchAreaKey[] = ["listings", "businesses", "promotions", "pages"];
const CONTENT_AREAS: readonly PublicCollection[] = ["listings", "businesses", "promotions"];

type SearchPageProps = {
  searchParams: Promise<{
    q?: string | string[];
    province?: string | string[];
    city?: string | string[];
    org?: string | string[];
    area?: string | string[];
  }>;
};

function cleanQuery(value: string | string[] | undefined) {
  return (typeof value === "string" ? value : "").replace(/\s+/g, " ").trim().slice(0, 100);
}

async function readInitialSearchArea(
  collection: PublicCollection,
  params: { query: string; province: string; city: string; org: string; limit: number }
): Promise<InitialSearchAreaResult> {
  try {
    const searchParams = new URLSearchParams({
      q: params.query,
      page: "1",
      limit: String(params.limit),
    });
    if (params.province) searchParams.set("province", params.province);
    if (params.city) searchParams.set("city", params.city);
    if (params.org) searchParams.set("org", params.org);
    const result = await readRestoredCollection(
      foundationServerPublicApi(),
      collection,
      searchParams
    );
    return {
      rows: result.rows as unknown as Result[],
      total: result.total,
      limit: params.limit,
      error: false,
    };
  } catch {
    return { rows: [], total: 0, limit: params.limit, error: true };
  }
}

export async function generateMetadata({ searchParams }: SearchPageProps): Promise<Metadata> {
  const query = cleanQuery((await searchParams).q);
  return {
    // Names the search in the browser tab and history, e.g. "plumber" – Search.
    title: query ? `“${query.slice(0, 60)}” – Search` : "Search",
    description: "Search listings, businesses, tourism, events and website pages.",
    robots: { index: false, follow: true },
  };
}

export default async function SearchPage({ searchParams }: SearchPageProps) {
  const params = await searchParams;
  const query = cleanQuery(params.q);
  const province = normalizeProvinceName(
    typeof params.province === "string" ? params.province.slice(0, 60) : ""
  );
  // Cities are stored in title case (e.g. "Richards Bay").
  const typedCity = (typeof params.city === "string" ? params.city : "")
    .replace(/[^\p{L}\p{N}\s'-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .toLowerCase()
    .replace(/(^|[\s'-])\p{L}/gu, (match) => match.toUpperCase());
  const city = (province && resolveCityName(province, typedCity)) || typedCity;
  const area = AREAS.find((key) => key === params.area);
  const org =
    typeof params.org === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(params.org) ? params.org : "";

  const activeCollections = org ? (["businesses"] as const) : CONTENT_AREAS;
  const shouldSearch = Boolean(query && isSearchable(query));

  const [initialOrganisations, areaEntries] = await Promise.all([
    readFoundationOrganisationDirectory(foundationServerPublicApi())
      .then((entries) => entries.map(({ slug, name }) => ({ slug, name })))
      .catch(() => []),
    shouldSearch
      ? Promise.all(
          activeCollections.map(async (collection) => [
            collection,
            await readInitialSearchArea(collection, {
              query,
              province: province ?? "",
              city,
              org,
              limit: area === collection ? 12 : 4,
            }),
          ])
        )
      : Promise.resolve(null),
  ]);

  const initialResults = areaEntries
    ? (Object.fromEntries(areaEntries) as Partial<
        Record<(typeof CONTENT_AREAS)[number], InitialSearchAreaResult>
      >)
    : undefined;

  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main id="main-content" className="flex-1">
        <SiteSearch
          key={`${query}:${province}:${city}:${org}`}
          query={query}
          province={province ?? ""}
          city={city}
          org={org}
          area={area}
          initialOrganisations={initialOrganisations}
          initialResults={initialResults}
        />
      </main>
      <Footer />
    </div>
  );
}
