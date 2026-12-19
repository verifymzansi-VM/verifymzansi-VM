import { Suspense } from "react";
import {
  restoredBusinessDetail,
  restoredStorefront,
  restoredStorefrontFirstPage,
} from "@/lib/foundation/marketplace-server";
import { BusinessStorefront } from "@/components/business/business-storefront";
import { STOREFRONT_PAGE_SIZE, type StorefrontSummary } from "@/lib/presentation/storefront";
import reference from "@/lib/domains/taxonomy/reference.json";
import { readRestoredBusinessAffiliations } from "@/lib/foundation/public-business-affiliations";
import { foundationServerPublicApi } from "@/lib/foundation/server-public";
import { publicPageMetadata } from "@/lib/sharing/page-metadata";
import type { Metadata } from "next";
import { StreamedBusinessAffiliations } from "@/components/organisations/streamed-business-affiliations";
import { ContactActionTracker } from "@/components/analytics/contact-action-tracker";
import { notFound, redirect } from "next/navigation";
import { Breadcrumbs } from "@/components/layout/breadcrumbs";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import type { BusinessPromotionRecord } from "@/components/business/business-detail-content";
import { BusinessLayoutRouter } from "@/components/business/layouts/business-layout-router";
import { readAccountVerificationStatus } from "@/lib/account/compat";
import { computeTrustLevel } from "@/lib/constants/trust-scale";
import { isTourismBusinessRecord } from "@/lib/presentation/business-facts";
import { ImmersiveDetailGate } from "@/components/immersive/immersive-detail-gate";
import { presentBusinessSlide } from "@/lib/feed/presenters";
import { preloadHeroImage } from "@/lib/media/preload-hero-image";

export interface BusinessDetailPageProps {
  params: Promise<{ id: string }>;
}

type BusinessDetailSection = "business" | "tourism";

function getBreadcrumbs(
  isOwnerPreview: boolean,
  businessName: string,
  section: BusinessDetailSection
) {
  const sectionLabel = section === "tourism" ? "Tourism & Events" : "Mzansi Business";
  const dashboardHref =
    section === "tourism" ? "/dashboard/tourism-events" : "/dashboard/businesses";
  const publicHref = section === "tourism" ? "/tourism-events" : "/mzansi-business";

  return isOwnerPreview
    ? [
        { label: "Dashboard", href: "/dashboard" },
        { label: sectionLabel, href: dashboardHref },
        { label: businessName },
      ]
    : [
        { label: "Home", href: "/" },
        { label: sectionLabel, href: publicHref },
        { label: businessName },
      ];
}

function getPreviewLabel(status: string) {
  if (status === "draft") return "Draft";
  if (status === "rejected") return "Rejected";
  if (status === "pending_moderation") return "Pending moderation";
  return "Preview";
}

function getPreviewDescription(status: string) {
  if (status === "draft") {
    return "Draft — only visible to you. Submit to go live.";
  }

  if (status === "rejected") {
    return "Rejected — only visible to you. Update and resubmit.";
  }

  return "Awaiting moderation — only visible to you until approved.";
}

export async function generateBusinessDetailMetadata(
  id: string,
  section: BusinessDetailSection = "business"
): Promise<Metadata | null> {
  const detail = await restoredBusinessDetail(id);

  if (!detail) {
    return null;
  }

  if (detail.isOwnerPreview)
    return { title: "Private profile preview", robots: { index: false, follow: false } };

  const isTourismBusiness = isTourismBusinessRecord(detail.business);
  if (section === "tourism" && !isTourismBusiness) {
    return null;
  }

  const resolvedSection = section === "tourism" || isTourismBusiness ? "tourism" : "business";
  const sectionTitle = resolvedSection === "tourism" ? "Tourism & Events" : "Mzansi Business";

  return publicPageMetadata({
    previewType: "business",
    title: `${detail.business.business_name} | ${sectionTitle}`,
    description: detail.business.description,
    path: `${resolvedSection === "tourism" ? "/tourism-events" : "/mzansi-business"}/${detail.business.id}`,
    image:
      detail.business.video_thumbnail ||
      detail.business.cover_photo ||
      detail.business.gallery_photos?.[0],
    video: detail.business.cover_video,
  });
}

/** The public business page's reads that need only its id: organisation
 * tags (streamed below the fold), and the lightweight storefront summary
 * (awaited so businesses with stock keep the classic page rather than the
 * immersive viewer; the stock page itself streams below the fold). */
function businessSideReads(id: string) {
  const affiliations = Promise.resolve()
    .then(() => readRestoredBusinessAffiliations(foundationServerPublicApi(), [id]))
    .catch(() => []);
  const storefront = restoredStorefront(id).catch(() => null);
  return [affiliations, storefront] as const;
}

async function StreamedBusinessStorefront({
  storefront,
  stockPromise,
}: {
  storefront: StorefrontSummary;
  stockPromise: ReturnType<typeof restoredStorefrontFirstPage>;
}) {
  const stock = await stockPromise;
  if (!stock?.cards.length) return null;
  return (
    <BusinessStorefront
      storefront={storefront}
      areaLabels={Object.fromEntries(
        storefront.areas.map(({ province, city }) => [
          `${province}:${city}`,
          reference.cities.find((row) => row.id === city)?.label ?? city,
        ])
      )}
      initial={stock}
    />
  );
}

export async function BusinessDetailPageContent({
  id,
  section = "business",
  redirectTourism = false,
  notFoundOnMissing = true,
}: {
  id: string;
  section?: BusinessDetailSection;
  redirectTourism?: boolean;
  notFoundOnMissing?: boolean;
}) {
  // On a business address the reads that need only the id start with the post
  // read (the proxy has already answered 404 for a missing post). A tourism
  // address may name an event, so it reads them after the business is found.
  const early = section === "business" ? businessSideReads(id) : null;
  const detail = await restoredBusinessDetail(id);

  if (!detail) {
    if (notFoundOnMissing) {
      notFound();
    }
    return null;
  }

  const { business, ownerProfile, isOwnerPreview } = detail;
  preloadHeroImage(
    business.video_thumbnail || business.cover_photo || business.gallery_photos?.[0]
  );
  const promotions: BusinessPromotionRecord[] = detail.promotions;
  const isTourismBusiness = isTourismBusinessRecord(business);
  if (section === "tourism" && !isTourismBusiness) {
    if (notFoundOnMissing) {
      notFound();
    }
    return null;
  }

  const resolvedSection = section === "tourism" || isTourismBusiness ? "tourism" : "business";

  if (redirectTourism && !isOwnerPreview && resolvedSection === "tourism") {
    redirect(`/tourism-events/${business.id}`);
  }

  const trustLevel = ownerProfile
    ? computeTrustLevel(readAccountVerificationStatus(ownerProfile))
    : null;
  const breadcrumbs = getBreadcrumbs(isOwnerPreview, business.business_name, resolvedSection);
  const [affiliationsPromise, storefrontPromise] = isOwnerPreview
    ? [null, null]
    : (early ?? businessSideReads(business.id));
  const storefront = storefrontPromise ? await storefrontPromise : null;
  const hasStorefront = Boolean(storefront && storefront.listings > 0);
  const stockPromise =
    hasStorefront && storefront
      ? restoredStorefrontFirstPage(storefront, STOREFRONT_PAGE_SIZE).catch(() => null)
      : null;
  const promotionsWithLikes = promotions.map((promotion) => ({
    ...promotion,
    view_count: null,
    like_count: null,
    viewer_has_liked: false,
  }));
  const businessViewCount = business.view_count ?? 0;
  // Owner previews of drafts keep the classic page with its preview banner; so
  // does a business with a storefront, whose stock the viewer cannot show.
  const immersiveSlide =
    !isOwnerPreview && !hasStorefront
      ? presentBusinessSlide(business, ownerProfile, promotions, {
          views: businessViewCount,
          likes: business.like_count ?? 0,
          viewerHasLiked: false,
          shares: null,
        })
      : null;

  const page = (
    <div>
      <div className="container-page space-y-5 py-5 lg:space-y-6 lg:py-8">
        <Breadcrumbs items={breadcrumbs} />

        {isOwnerPreview && (
          <Alert variant="warning">
            <div className="space-y-2">
              <Badge variant="secondary" className="w-fit">
                Owner preview
              </Badge>
              <AlertTitle>{getPreviewLabel(business.status)}</AlertTitle>
              <AlertDescription>{getPreviewDescription(business.status)}</AlertDescription>
            </div>
          </Alert>
        )}

        {!isOwnerPreview ? (
          <ContactActionTracker table="businesses" id={business.id} website={business.website} />
        ) : null}
        <BusinessLayoutRouter
          business={{
            ...business,
            view_count: businessViewCount,
          }}
          trustLevel={trustLevel}
          ownerProfile={ownerProfile}
          promotions={promotionsWithLikes}
          showPublicActions={!isOwnerPreview}
          hideLiveOffers={hasStorefront}
        />
        {hasStorefront && storefront && stockPromise ? (
          <Suspense
            fallback={
              <div className="h-48 animate-pulse rounded-2xl bg-muted/60" aria-hidden="true" />
            }
          >
            <StreamedBusinessStorefront storefront={storefront} stockPromise={stockPromise} />
          </Suspense>
        ) : null}
        {affiliationsPromise ? (
          <StreamedBusinessAffiliations promise={affiliationsPromise} />
        ) : null}
      </div>
    </div>
  );

  return immersiveSlide ? (
    <ImmersiveDetailGate initialSlide={immersiveSlide}>{page}</ImmersiveDetailGate>
  ) : (
    page
  );
}
