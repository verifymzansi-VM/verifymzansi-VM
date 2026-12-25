import type { Metadata } from "next";
import { safeJsonLd } from "@/lib/utils/sanitize-html";
import { HomeProgrammeShowcase } from "@/components/home/home-programme-showcase";
import { SponsorStrip } from "@/components/organisations/sponsor-strip";
import { CategoryShowroom } from "@/components/showrooms/category-showroom";
import { CATEGORY_LISTINGS_ID } from "@/components/showrooms/category-showroom-content";
import { Suspense } from "react";
import { PageHeader } from "@/components/layout";
import { DisableMobileAutoplay } from "@/contexts/autoplay-policy-context";
import { MzansiBusinessGrid } from "./grid";
import { MzansiBusinessFilterSync } from "./filter-sync";
import { ListingGridSkeleton } from "@/components/listings/listing-skeleton";

import { BusinessDiscoveryBar } from "./discovery-bar";
import { BusinessFilterDrawer } from "@/components/listings/business-filter-drawer";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { getRequiredVerifyMzansiCategorySeo } from "@/lib/seo/public-categories";

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || "https://verifymzansi.com";
const categorySeo = getRequiredVerifyMzansiCategorySeo("mzansi-business");

export const metadata: Metadata = {
  title: categorySeo.title,
  description: categorySeo.description,
  alternates: {
    canonical: `${BASE_URL}/mzansi-business`,
  },
  openGraph: {
    title: categorySeo.title,
    description: categorySeo.description,
    url: `${BASE_URL}/mzansi-business`,
  },
};

export default async function MzansiBusinessPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: categorySeo.searchName,
    alternateName: categorySeo.name,
    url: `${BASE_URL}/mzansi-business`,
    description: categorySeo.searchSummary,
    isPartOf: {
      "@type": "WebSite",
      name: "VerifyMzansi",
      url: BASE_URL,
    },
    about: ["business directory", "local services", "ID-reviewed representatives", "South Africa"],
  };

  return (
    <DisableMobileAutoplay>
      <div className="space-y-0">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
        />
        <Suspense fallback={null}>
          <MzansiBusinessFilterSync />
        </Suspense>

        {/* ── Category welcome (the swiping showroom stays on the home page) ── */}
        <CategoryShowroom vertical="business" />

        {/* Business Sponsors: a separate band after the showroom, never inside it. */}
        <Suspense fallback={null}>
          <SponsorStrip />
        </Suspense>

        <Suspense fallback={null}>
          <HomeProgrammeShowcase placement="business" />
        </Suspense>

        {/* ── Main Content ─────────────────────────────────── */}
        <div
          id={CATEGORY_LISTINGS_ID}
          className="container-page scroll-mt-36 py-8 space-y-7 lg:scroll-mt-24 lg:py-10"
        >
          {/* Compact mobile header; the room on the right is for the filter tab,
              and without the arrow the heading stays on one line on phones. */}
          <div className="flex items-center justify-between gap-2 pr-8 sm:pr-6 md:pr-4 lg:hidden">
            <h1 className="font-display text-lg font-bold tracking-tight">Mzansi Business</h1>
            <Button asChild size="sm" variant="outline" className="h-11 gap-1">
              <Link href="/post/create-business">
                Add a business
                <ArrowRight className="hidden h-4 w-4 sm:block" />
              </Link>
            </Button>
          </div>

          {/* Mobile filter drawer (FAB visible < lg only) */}
          <BusinessFilterDrawer />

          <div className="flex gap-6 lg:gap-8">
            <aside className="hidden w-72 shrink-0 lg:block" aria-label="Business filters">
              <div className="sticky top-24">
                <Suspense
                  fallback={
                    <div className="space-y-3">
                      <Skeleton className="h-8 w-full" />
                      <Skeleton className="h-6 w-3/4" />
                      <Skeleton className="h-6 w-1/2" />
                      <Skeleton className="h-6 w-2/3" />
                    </div>
                  }
                >
                  <BusinessDiscoveryBar />
                </Suspense>
              </div>
            </aside>

            <section className="min-w-0 flex-1 space-y-6">
              <PageHeader
                title="Mzansi Business"
                breadcrumbs={[{ label: "Mzansi Business" }]}
                className="hidden lg:block"
              >
                <Button
                  asChild
                  size="sm"
                  variant="outline"
                  className="h-11 gap-2 elev-xs hover:elev-sm"
                >
                  <Link href="/post/create-business">
                    Add a business
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
              </PageHeader>

              <Suspense fallback={<ListingGridSkeleton count={6} />}>
                <MzansiBusinessGrid />
              </Suspense>
            </section>
          </div>
        </div>
      </div>
    </DisableMobileAutoplay>
  );
}
