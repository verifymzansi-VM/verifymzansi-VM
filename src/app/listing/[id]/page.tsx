import { Suspense } from "react";
import Link from "next/link";
import { publicPersonName } from "@/lib/account/public-name";
import { safeJsonLd } from "@/lib/utils/sanitize-html";
import {
  restoredListingDetail,
  restoredPublicDetail,
  restoredStorefrontSeller,
} from "@/lib/foundation/marketplace-server";
import { readRestoredCollection } from "@/lib/foundation/marketplace-read";
import { foundationServerPublicApi } from "@/lib/foundation/server-public";
import { notFound } from "next/navigation";
import { StreamedBusinessAffiliations } from "@/components/organisations/streamed-business-affiliations";
import { readRestoredBusinessAffiliations } from "@/lib/foundation/public-business-affiliations";
import { ContactActionTracker } from "@/components/analytics/contact-action-tracker";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { Breadcrumbs } from "@/components/layout/breadcrumbs";
import {
  ListingDetailContent,
  type SimilarListingRow,
} from "@/components/listings/listing-detail-content";
import { ListingCard } from "@/components/listings/listing-card";
import { feedSourceAttribute } from "@/lib/feed/session";
import type { Metadata } from "next";
import { normalizeOwnerRecord, normalizeOwnerRecords } from "@/lib/account/compat";
import { ImmersiveDetailGate } from "@/components/immersive/immersive-detail-gate";
import { publicPageMetadata } from "@/lib/sharing/page-metadata";
import { presentListingSlide } from "@/lib/feed/presenters";
import { preloadHeroImage } from "@/lib/media/preload-hero-image";
import { initialsOf } from "@/lib/utils/initials";

interface ListingDetailPageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: ListingDetailPageProps): Promise<Metadata> {
  const { id } = await params;
  const listing = await restoredListingDetail(id);

  if (!listing) {
    return { title: "Post not found" };
  }

  return publicPageMetadata({
    title: `${listing.title} | Mzansi Market`,
    description: listing.description,
    path: `/listing/${id}`,
    image: listing.video_thumbnail || listing.photos?.[0],
    video: listing.videos?.[0],
    width: listing.media_width,
    height: listing.media_height,
  });
}

export default async function ListingDetailPage({ params }: ListingDetailPageProps) {
  const { id } = await params;
  // Reads that need only the address start with the post read, not after it
  // (the proxy has already answered 404 for a missing post).
  const sellerBusinessRead = restoredStorefrontSeller(id);
  const affiliationsRead = Promise.resolve()
    .then(() => readRestoredBusinessAffiliations(foundationServerPublicApi(), [id]))
    .catch(() => []);
  sellerBusinessRead.catch(() => {
    // Only marks it handled: the page awaits it below and meets any error
    // there; if notFound() leaves it unread, the failure has nothing to affect.
  });
  const rawListing = await restoredListingDetail(id);

  const listing = rawListing ? normalizeOwnerRecord(rawListing) : null;

  if (!listing) notFound();

  preloadHeroImage(listing.video_thumbnail || listing.photos?.[0]);

  const publicPost = await restoredPublicDetail(id);
  const seller = publicPost
    ? {
        id: null,
        display_name: publicPost.seller.public_name,
        account_verification_status: publicPost.seller.identity_verified
          ? ("verified" as const)
          : null,
        phone: null,
      }
    : null;

  // Publish phone only when the poster explicitly selected a phone contact method.
  // The number never reaches the page: everyone, the seller included, taps
  // "Show contact number" to get it, so this public page reads no session.
  const publishesPhone = listing.contact_methods?.some((method: string) =>
    ["call", "whatsapp"].includes(method)
  );
  const safeSeller = seller
    ? {
        ...seller,
        display_name: publicPersonName(seller.display_name),
        phone: null,
        has_phone: Boolean(publishesPhone),
        masked_phone_public: null,
        // Use the location selected for this post, never a private account location.
        location_city: listing.location_city,
        location_province: listing.location_province,
      }
    : null;

  const sellerBusiness = await sellerBusinessRead;
  const similarCollectionRead = readRestoredCollection(
    foundationServerPublicApi(),
    "listings",
    new URLSearchParams({ category: listing.category ?? "", limit: "5" }),
    { withEngagement: false }
  ).catch(() => ({ rows: [] }));
  const listingViewCount = listing.view_count ?? 0;

  const immersiveSlide = presentListingSlide(
    listing,
    seller
      ? {
          display_name: publicPersonName(seller.display_name),
          account_verification_status: seller.account_verification_status,
          phone: seller.phone,
          // The desktop viewer offers WhatsApp and Call (fetched on the tap)
          // when the seller chose them, as the phone page does.
          has_phone: Boolean(publishesPhone),
        }
      : null,
    {
      views: listingViewCount,
      likes: listing.like_count ?? 0,
      viewerHasLiked: false,
      shares: null,
    }
  );
  // The desktop viewer's seller card names the storefront's business and opens it.
  if (sellerBusiness)
    immersiveSlide.owner = {
      ...immersiveSlide.owner,
      name: sellerBusiness.name,
      initials: initialsOf(sellerBusiness.name, "B"),
      logoUrl: sellerBusiness.logoUrl ?? null,
      href: `/mzansi-business/${sellerBusiness.id}`,
    };

  // A post with no amount that is not Free (a job with no salary, "Price on request")
  // must not be published to search engines as an R0 offer.
  const hidesPrice = !listing.price_cents && listing.price_mode !== "free";
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: listing.title,
    description: listing.description?.slice(0, 300),
    ...(listing.photos?.[0] && { image: listing.photos[0] }),
    ...(!hidesPrice && {
      offers: {
        "@type": "Offer",
        priceCurrency: "ZAR",
        price: listing.price_cents ? (listing.price_cents / 100).toFixed(2) : "0",
        availability: "https://schema.org/InStock",
        seller: sellerBusiness
          ? { "@type": "Organization", name: sellerBusiness.name }
          : safeSeller
            ? { "@type": "Person", name: safeSeller.display_name }
            : undefined,
      },
    }),
  };

  const page = (
    <div className="flex min-h-screen flex-col">
      <Header />
      {/* nosemgrep: typescript.react.security.audit.react-dangerouslysetinnerhtml.react-dangerouslysetinnerhtml */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }} />

      <main id="main-content" className="flex-1">
        <div className="container-page py-4 space-y-5">
          <Breadcrumbs
            items={[{ label: "Mzansi Market", href: "/mzansi-market" }, { label: listing.title }]}
          />
          <ContactActionTracker table="listings" id={listing.id} />
          <ListingDetailContent
            listing={{
              ...listing,
              view_count: listingViewCount,
            }}
            seller={safeSeller}
            sellerBusiness={sellerBusiness}
            similarListingsSlot={
              <Suspense fallback={null}>
                <StreamedSimilarListings id={id} collectionPromise={similarCollectionRead} />
              </Suspense>
            }
            showContactActions={true}
          />
          <StreamedBusinessAffiliations promise={affiliationsRead} />
        </div>
      </main>

      <Footer />
    </div>
  );

  // Desktop opens the post viewer; phones, search engines and no-JS visitors get `page`.
  return <ImmersiveDetailGate initialSlide={immersiveSlide}>{page}</ImmersiveDetailGate>;
}

async function StreamedSimilarListings({
  id,
  collectionPromise,
}: {
  id: string;
  collectionPromise: Promise<{ rows: Array<Record<string, unknown>> }>;
}) {
  const similarCollection = await collectionPromise;
  const similarListings = similarCollection.rows.filter((row) => row.id !== id).slice(0, 4);
  if (similarListings.length === 0) return null;

  const similarItems = (
    normalizeOwnerRecords(
      similarListings as unknown as Array<
        SimilarListingRow & {
          owner_id?: string | null;
          seller_id?: string | null;
          featured_until?: string | null;
        }
      >
    ) as Array<SimilarListingRow & { featured_until?: string | null }>
  ).map(({ featured_until, ...item }) => ({
    ...item,
    featured: Boolean(featured_until && new Date(featured_until) > new Date()),
  })) as SimilarListingRow[];

  return (
    <div className="space-y-3 lg:col-span-2">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-muted-foreground">Keep browsing</p>
          <h2 className="font-display text-xl font-semibold">Similar listings</h2>
        </div>
        <Link
          href="/mzansi-market"
          className="text-sm font-medium text-brand-green hover:underline"
        >
          View all
        </Link>
      </div>
      <div
        className="grid grid-cols-2 gap-3 lg:grid-cols-[repeat(auto-fill,minmax(0,15rem))]"
        data-feed-source={feedSourceAttribute({ kind: "rail", label: "Similar listings" })}
      >
        {similarItems.map((item) => {
          const videoUrl = item.videos?.[0];
          return (
            <ListingCard
              key={item.id}
              id={item.id}
              title={item.title}
              price={item.price_cents ?? 0}
              priceMode={item.price_mode}
              negotiable={item.price_negotiable}
              imageUrl={videoUrl || item.photos?.[0]}
              posterUrl={item.video_thumbnail || item.photos?.[0] || undefined}
              isVideo={Boolean(videoUrl)}
              province={item.location_province}
              city={item.location_city}
              category={item.category}
              attributes={item.attributes}
              condition={item.condition ?? undefined}
              createdAt={item.created_at}
              ownerTrustLevel={0}
              viewCount={undefined}
              featured={item.featured}
              logoUrl={item.logo_url}
              focalX={item.focal_x}
              focalY={item.focal_y}
              mediaWidth={item.media_width}
              mediaHeight={item.media_height}
            />
          );
        })}
      </div>
    </div>
  );
}
