import { Skeleton } from "@/components/ui/skeleton";

/** Shaped like /dashboard/profile: title, avatar card, 3 tabs, and form card. */
export default function DashboardProfileLoading() {
  return (
    <div className="max-w-2xl space-y-5" aria-busy="true" aria-label="Loading your profile">
      <div className="space-y-4">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-9 w-36" />
      </div>

      {/* Identity summary card */}
      <div className="flex items-center gap-4 rounded-2xl border border-border/70 bg-card p-4 sm:p-5">
        <Skeleton className="h-16 w-16 shrink-0 rounded-full" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-52 max-w-full" />
          <Skeleton className="h-5 w-24 rounded-full" />
        </div>
      </div>

      {/* 3-tab bar */}
      <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-muted p-1">
        <Skeleton className="h-9 rounded-lg" />
        <Skeleton className="h-9 rounded-lg" />
        <Skeleton className="h-9 rounded-lg" />
      </div>

      {/* Form card */}
      <div className="space-y-4 rounded-2xl border border-border/70 bg-card p-5">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-11 w-full rounded-xl" />
          </div>
        ))}
        <Skeleton className="h-11 w-36 rounded-full" />
      </div>
    </div>
  );
}
