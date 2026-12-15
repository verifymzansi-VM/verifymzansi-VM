import { Header } from "@/components/layout/header";
import { RouteLoadingFrame } from "@/components/layout/route-loading-frame";
import { HeroBannerSkeleton } from "@/components/home/hero-banner-skeleton";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { Skeleton } from "@/components/ui/skeleton";
import AuthLayout from "@/app/(auth)/layout";
import AuthLoading from "@/app/(auth)/loading";
import MarketplaceLayout from "@/app/(marketplace)/layout";
import MarketplaceLoading from "@/app/(marketplace)/loading";
import BusinessDetailLoading from "@/app/(marketplace)/mzansi-business/[id]/loading";
import EventsLoading from "@/app/(marketplace)/promotions/events/loading";
import TourismEventsLayout from "@/app/tourism-events/layout";
import TourismEventDetailLoading from "@/app/tourism-events/[id]/loading";
import DashboardLoading from "@/app/dashboard/loading";
import BusinessesLoading from "@/app/dashboard/businesses/loading";
import LeadsLoading from "@/app/dashboard/leads/loading";
import ListingsLoading from "@/app/dashboard/listings/loading";
import MetricsLoading from "@/app/dashboard/metrics/loading";
import DashboardProfileLoading from "@/app/dashboard/profile/loading";
import AdminLoading from "@/app/admin/loading";
import VerificationLoading from "@/app/verification/loading";
import DsarLoading from "@/app/dsar/loading";

/**
 * Shared by every route while its own content is still streaming. On a full
 * page load it paints before a section's layout and loading screen, so it
 * draws what the page will show next: the real site header on ordinary pages,
 * the showroom placeholder on the homepage, and a section's own layout and
 * loading screen inside a section. A phone's first paint then matches the page.
 */
export default function GlobalLoading() {
  const dashboard = (loading: React.ReactNode) => (
    <DashboardShell initialBadges={{}}>{loading}</DashboardShell>
  );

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
        dashboard: dashboard(<DashboardLoading />),
        dashboardBusinesses: dashboard(<BusinessesLoading />),
        dashboardLeads: dashboard(<LeadsLoading />),
        dashboardListings: dashboard(<ListingsLoading />),
        dashboardMetrics: dashboard(<MetricsLoading />),
        dashboardProfile: dashboard(<DashboardProfileLoading />),
        admin: <AdminLoading />,
        verification: <VerificationLoading />,
        dsar: <DsarLoading />,
      }}
    />
  );
}
