import { Header } from "@/components/layout/header";
import { RouteLoadingFrame } from "@/components/layout/route-loading-frame";
import { HeroBannerSkeleton } from "@/components/home/hero-banner-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { AuthShell } from "@/components/auth/auth-shell";
import AuthLoading from "@/app/(auth)/loading";
import MarketplaceLoading from "@/app/(marketplace)/loading";
import BusinessDetailLoading from "@/app/(marketplace)/mzansi-business/[id]/loading";
import EventsLoading from "@/app/(marketplace)/promotions/events/loading";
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
 * No frame carries `id="main-content"`: while a page streams in, the frame
 * and the page are briefly in the document together, and the id is the page's.
 *
 * Everything imported here ships in every page's start-up JavaScript, so only
 * light, mostly server-rendered pieces belong here (see check:bundle-budget).
 * The dashboard and admin shells are client code, so their pages get a plain
 * frame without the site header instead.
 */
export default function GlobalLoading() {
  // The section layouts' header and page area, without their footer (below the
  // first screen) and without the page's `id="main-content"`: the loading frame
  // and the page are briefly in the document together while the page streams.
  const withHeader = (loading: React.ReactNode) => (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main className="flex-1 scroll-mt-24">{loading}</main>
    </div>
  );

  return (
    <RouteLoadingFrame
      header={<Header />}
      page={
        <main className="container-page flex-1 space-y-6 py-6">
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
          <main className="flex-1 scroll-mt-24">
            <HeroBannerSkeleton />
          </main>
        ),
        auth: (
          <AuthShell loadingFrame>
            <AuthLoading />
          </AuthShell>
        ),
        market: withHeader(<MarketplaceLoading />),
        businessDetail: withHeader(<BusinessDetailLoading />),
        promotionEvents: withHeader(<EventsLoading />),
        tourism: withHeader(<MarketplaceLoading />),
        tourismDetail: withHeader(<TourismEventDetailLoading />),
        signedIn: (
          <main className="min-h-screen">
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
