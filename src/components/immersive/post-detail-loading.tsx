import { Skeleton } from "@/components/ui/skeleton";

/**
 * Responsive detail loading shell shared across business, market listing, and
 * tourism/event detail routes. On desktop (>=1024px) it mirrors the full-screen
 * ImmersiveViewer layout so users never see an old classic layout flash first;
 * on phones and tablets it mirrors the 9:16 portrait detail page.
 */
export function PostDetailLoading({ desktopOnly = false }: { desktopOnly?: boolean } = {}) {
  return (
    <>
      {/* Desktop: mirrors ImmersiveViewer (left toolbar + side panel + 9:16 stage + contact panel) */}
      <div
        className="fixed inset-0 z-50 hidden bg-background lg:flex"
        aria-busy="true"
        aria-label="Loading post"
      >
        <div
          className="flex w-16 shrink-0 flex-col items-center gap-3 border-r border-border/60 py-4"
          aria-hidden="true"
        >
          <Skeleton className="h-10 w-10 rounded-full" />
          <Skeleton className="mt-4 h-10 w-10 rounded-full" />
          <Skeleton className="h-10 w-10 rounded-full" />
          <Skeleton className="h-10 w-10 rounded-full" />
        </div>
        <div className="grid min-w-0 flex-1 grid-cols-[auto_minmax(280px,420px)] items-center justify-center gap-6 px-6 xl:grid-cols-[minmax(260px,420px)_auto_minmax(260px,420px)]">
          {/* Left overview panel (xl+) */}
          <div
            className="hidden h-[calc(100dvh-16px)] space-y-5 rounded-[28px] border border-border/70 bg-card p-6 xl:block"
            aria-hidden="true"
          >
            <div className="flex gap-2">
              <Skeleton className="h-6 w-20 rounded-full" />
              <Skeleton className="h-6 w-24 rounded-full" />
            </div>
            <Skeleton className="h-8 w-4/5" />
            <Skeleton className="h-9 w-36" />
            <div className="space-y-2.5 border-t border-border/60 pt-5">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          </div>

          {/* Center 9:16 media stage */}
          <div className="flex items-center gap-3" aria-hidden="true">
            <Skeleton className="h-[100dvh] w-[min(calc(100dvh*0.5625),calc(100vw-592px))] rounded-none xl:w-[min(calc(100dvh*0.5625),calc(100vw-844px))]" />
            <div className="flex w-[104px] flex-col items-center gap-4">
              <Skeleton className="h-14 w-14 rounded-full" />
              <Skeleton className="h-14 w-14 rounded-full" />
              <Skeleton className="mt-6 h-12 w-12 rounded-full" />
              <Skeleton className="h-12 w-12 rounded-full" />
            </div>
          </div>

          {/* Right contact & details panel */}
          <div
            className="h-[calc(100dvh-16px)] space-y-5 rounded-[28px] border border-border/70 bg-card p-6"
            aria-hidden="true"
          >
            <div className="flex items-center gap-3">
              <Skeleton className="h-11 w-11 shrink-0 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3.5 w-20" />
                <Skeleton className="h-5 w-40" />
              </div>
            </div>
            <div className="space-y-2.5 rounded-2xl border border-border/60 p-3">
              <Skeleton className="h-11 w-full rounded-full" />
              <Skeleton className="h-11 w-full rounded-full" />
            </div>
            <div className="space-y-2.5 border-t border-border/60 pt-4">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          </div>
        </div>
      </div>

      {/* Desktop flow spacer: keeps sibling footers below the viewport while the
          fixed desktop skeleton streams inside MarketplaceLayout (0 CLS). */}
      {!desktopOnly ? <div className="hidden min-h-[200vh] lg:block" aria-hidden="true" /> : null}

      {/* Mobile & tablet: mirrors the 9:16 portrait detail layout */}
      {!desktopOnly ? (
        <div
          className="container-page space-y-5 py-5 lg:hidden"
          aria-busy="true"
          aria-label="Loading post"
        >
          <Skeleton className="h-4 w-44" />
          <div className="mx-auto w-full max-w-[300px] sm:max-w-[320px]">
            <Skeleton className="aspect-[9/16] w-full rounded-[28px]" />
          </div>
          <div className="space-y-3 text-center">
            <div className="flex justify-center gap-2">
              <Skeleton className="h-6 w-20 rounded-full" />
              <Skeleton className="h-6 w-24 rounded-full" />
            </div>
            <Skeleton className="mx-auto h-7 w-3/4" />
            <Skeleton className="mx-auto h-8 w-36" />
          </div>
          <div className="space-y-3 rounded-2xl border border-border/70 bg-card p-5">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
          </div>
        </div>
      ) : null}
    </>
  );
}
