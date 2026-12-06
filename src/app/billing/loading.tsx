import { BrandSurface } from "@/components/brand";
import { Skeleton } from "@/components/ui/skeleton";

/** Shaped like /billing: green header band, free-post banner, and 3 term cards. */
export default function BillingLoading() {
  return (
    <div className="min-h-screen bg-background" aria-busy="true" aria-label="Loading billing">
      <BrandSurface as="section">
        <div className="container-page space-y-3 pb-9 pt-6 sm:pb-11 sm:pt-8">
          <Skeleton className="h-4 w-32 bg-white/15" />
          <Skeleton className="h-9 w-56 bg-white/15" />
          <Skeleton className="h-4 w-72 max-w-full bg-white/10" />
        </div>
      </BrandSurface>

      <div className="container-page space-y-8 py-8 sm:py-10">
        <Skeleton className="mx-auto h-20 w-full max-w-5xl rounded-2xl" />

        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 sm:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="space-y-4 rounded-3xl border border-border/70 bg-card p-6">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-10 w-28" />
              <div className="space-y-2.5 border-t border-border/60 pt-5">
                {Array.from({ length: 4 }).map((_, j) => (
                  <Skeleton key={j} className="h-4 w-full" />
                ))}
              </div>
              <Skeleton className="h-11 w-full rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
