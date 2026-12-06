import { Skeleton } from "@/components/ui/skeleton";

/** Shared loading shell for Mzansi Market, Mzansi Business, and Tourism & Events. */
export default function MarketplaceLoading() {
  return (
    <div className="space-y-0" aria-busy="true" aria-label="Loading">
      {/* Category welcome hero skeleton matching CategoryShowroom */}
      <div className="relative w-full bg-brand-green-950">
        <div className="container-page flex items-center gap-10 py-6 sm:py-8 lg:min-h-[480px]">
          <div className="min-w-0 max-w-2xl flex-1 space-y-4">
            <Skeleton className="h-6 w-28 rounded-full bg-white/15" />
            <Skeleton className="h-10 w-3/4 bg-white/15 sm:h-12" />
            <Skeleton className="h-5 w-full max-w-lg bg-white/10" />
            <div className="flex flex-wrap gap-2 pt-1">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-11 w-24 rounded-full bg-white/10" />
              ))}
            </div>
            <div className="flex items-center gap-4 pt-2">
              <Skeleton className="h-11 w-44 rounded-full bg-brand-gold-300/40" />
              <Skeleton className="hidden h-5 w-32 bg-white/15 sm:block" />
            </div>
          </div>
          <div className="hidden shrink-0 lg:block" aria-hidden="true">
            <Skeleton className="h-[390px] w-[220px] rounded-[28px] bg-white/10" />
          </div>
        </div>
      </div>

      {/* Main listings area */}
      <div className="container-page space-y-6 py-8 lg:py-10">
        <div className="flex items-center justify-between">
          <Skeleton className="h-7 w-44" />
          <Skeleton className="h-11 w-32 rounded-full" />
        </div>

        {/* 9:16 vertical card grid */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-5 xl:gap-6">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="overflow-hidden rounded-[22px] border border-border/70 bg-card">
              <Skeleton className="aspect-[9/16] w-full rounded-none" />
              <div className="flex items-center gap-2.5 p-3">
                <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
