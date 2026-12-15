import { Header } from "@/components/layout/header";
import { RouteLoadingFrame } from "@/components/layout/route-loading-frame";
import { HeroBannerSkeleton } from "@/components/home/hero-banner-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Shared by every route while its own content is still streaming. It draws the
 * real site header and, on the homepage, the same showroom placeholder the page
 * itself streams in, so the first paint on a phone already matches the page.
 */
export default function GlobalLoading() {
  return (
    <RouteLoadingFrame
      header={<Header />}
      home={
        <main id="main-content" className="flex-1 scroll-mt-24">
          <HeroBannerSkeleton />
        </main>
      }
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
    />
  );
}
