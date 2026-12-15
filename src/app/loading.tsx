import { Header } from "@/components/layout/header";
import { RouteLoadingFrame } from "@/components/layout/route-loading-frame";
import { HeroBannerSkeleton } from "@/components/home/hero-banner-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import AuthLayout from "@/app/(auth)/layout";
import AuthLoading from "@/app/(auth)/loading";
import MarketplaceLayout from "@/app/(marketplace)/layout";
import MarketplaceLoading from "@/app/(marketplace)/loading";
import BusinessDetailLoading from "@/app/(marketplace)/mzansi-business/[id]/loading";
import EventsLoading from "@/app/(marketplace)/promotions/events/loading";
import TourismEventsLayout from "@/app/tourism-events/layout";
import TourismEventDetailLoading from "@/app/tourism-events/[id]/loading";
import VerificationLoading from "@/app/verification/loading";
import DsarLoading from "@/app/dsar/loading";

/**
 * Shared by every route while its own content is still streaming. On a full
 * page load it paints before a section's layout and loading screen, so it
 * draws what the page will show next: the real site header on ordinary pages,
 * the showroom placeholder on the homepage, and a section's own layout and
 * loading screen inside a section. A phone's first paint then matches the page.
 *
 * Everything imported here ships in every page's start-up JavaScript, so only
 * light, mostly server-rendered pieces belong here (see check:bundle-budget).
 * The dashboard and admin shells are client code, so their pages get a plain
 * frame without the site header instead.
 */
export default function GlobalLoading() {
  return (
    <RouteLoadingFrame
      header={<Header />}
      page={
        <main id="main-content" className="container-page flex-1 space-y-6 py-6">
          <span className="sr-only" role="status">
            Loading
          </span>
          <div className="space-y-3">
            <Skeleton aria-hidden className="h-9 w-2/3 max-w-sm rounded-lg" />
            <Skeleton aria-hidden className="h-4 w-full max-w-md" />
          </div>
          <Skeleton aria-hidden className="h-56 w-full rounded-3xl sm:h-72" />
          <div className="space-y-3">
            <Skeleton aria-hidden className="h-7 w-52" />
            <Skeleton aria-hidden className="h-4 w-3/4" />
            <Skeleton aria-hidden className="h-4 w-1/2" />
          </div>
        </main>
      }
      sections={{
        home: (
          <main id="main-content" className="flex-1 scroll-mt-24">
            <HeroBannerSkeleton />
          </main>
        ),
        auth: (
          <AuthLayout>
            <AuthLoading />
          </AuthLayout>
        ),
        market: (
          <MarketplaceLayout>
            <MarketplaceLoading />
          </MarketplaceLayout>
        ),
        businessDetail: (
          <MarketplaceLayout>
            <BusinessDetailLoading />
          </MarketplaceLayout>
        ),
        promotionEvents: (
          <MarketplaceLayout>
            <EventsLoading />
          </MarketplaceLayout>
        ),
        tourism: (
          <TourismEventsLayout>
            <MarketplaceLoading />
          </TourismEventsLayout>
        ),
        tourismDetail: (
          <TourismEventsLayout>
            <TourismEventDetailLoading />
          </TourismEventsLayout>
        ),
        signedIn: (
          <main id="main-content" className="min-h-screen">
            <span className="sr-only" role="status">
              Loading
            </span>
          </main>
        ),
        verification: <VerificationLoading />,
        dsar: <DsarLoading />,
      }}
    />
  );
}
