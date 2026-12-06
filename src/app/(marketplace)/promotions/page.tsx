import type { Metadata } from "next";
import { safeJsonLd } from "@/lib/utils/sanitize-html";
import { HomeProgrammeShowcase } from "@/components/home/home-programme-showcase";
import { Suspense } from "react";
import { CategoryShowroom } from "@/components/showrooms/category-showroom";
import { DisableMobileAutoplay } from "@/contexts/autoplay-policy-context";

import { OfficialSocialLinks } from "@/components/shared/official-social-links";
import { ListingGridSkeleton } from "@/components/listings/listing-skeleton";
import { getServerPublicRuntimeConfig } from "@/lib/public-runtime-config";
import { PromotionsExplorer } from "./client";
import { getRequiredVerifyMzansiCategorySeo } from "@/lib/seo/public-categories";

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || "https://verifymzansi.com";
const categorySeo = getRequiredVerifyMzansiCategorySeo("tourism-events");

export const metadata: Metadata = {
  title: categorySeo.title,
  description: categorySeo.description,
  alternates: {
    canonical: `${BASE_URL}/tourism-events`,
  },
  openGraph: {
    title: categorySeo.title,
    description: categorySeo.description,
    url: `${BASE_URL}/tourism-events`,
  },
};

export default async function PromotionsPage() {
  const { officialSocialLinks } = getServerPublicRuntimeConfig();
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: categorySeo.searchName,
    alternateName: categorySeo.name,
    url: `${BASE_URL}/tourism-events`,
    description: categorySeo.searchSummary,
    isPartOf: {
      "@type": "WebSite",
      name: "VerifyMzansi",
      url: BASE_URL,
    },
    about: ["tourism", "accommodation", "experiences", "events", "South Africa"],
  };

  return (
    <DisableMobileAutoplay>
      <div className="space-y-0">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
        />
        {/* ── Category welcome (the swiping showroom stays on the home page) ── */}
        <CategoryShowroom vertical="tourism" />

        <Suspense fallback={null}>
          <HomeProgrammeShowcase placement="tourism" />
        </Suspense>

        <Suspense
          fallback={
            <div className="container-page py-8">
              <ListingGridSkeleton count={6} />
            </div>
          }
        >
          <PromotionsExplorer />
        </Suspense>

        <section aria-label="Our social media" className="container-page pb-10 lg:pb-12">
          <OfficialSocialLinks
            links={officialSocialLinks}
            tone="light"
            headingLevel={2}
            description="We share stays, tourism, events and markets on our social media, with the poster's permission."
            className="surface-card p-5 sm:p-6"
          />
        </section>
      </div>
    </DisableMobileAutoplay>
  );
}
