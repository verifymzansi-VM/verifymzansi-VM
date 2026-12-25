import { getVerificationLevel, VERIFICATION_LEVEL_LABELS } from "@/lib/account/verification-level";
import { IntroductoryTrialCard } from "@/components/dashboard/introductory-trial-card";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import Link from "next/link";
import Image from "next/image";
import { cn } from "@/lib/utils";
import {
  BRAND_SHIELD_LARGE_SRC,
  BrandSurface,
  brandGoldButtonClassName,
  brandOutlineButtonClassName,
} from "@/components/brand";
import { LayoutList, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { VerifiedTick } from "@/components/trust/verified-tick";
import { summarizeVerification } from "@/lib/account/verification-summary";
import { computeTrustLevel } from "@/lib/constants/trust-scale";
import { EmailConfirmedToast } from "@/components/dashboard/email-confirmed-toast";
import { DashboardOnboarding } from "@/components/dashboard/dashboard-onboarding";
import {
  ListingManagerMini,
  type MiniListingPost,
} from "@/components/dashboard/listing-manager-mini";
import { QuickLinks } from "@/components/dashboard/quick-links";
import { PartnerCodeBox } from "@/components/dashboard/partner-code-box";
import { DashboardLiveLeadAlerts } from "@/components/dashboard/dashboard-live-lead-alerts";
import { RecentLeads, type RecentLead } from "@/components/dashboard/recent-leads";
import { VerificationStatusCard } from "@/components/dashboard/verification-status-card";
import { YourPatches } from "@/components/dashboard/your-patches";
import { SuspensionNotice } from "@/components/dashboard/suspension-notice";
import { readSelfReviewSession } from "@/lib/foundation/self-review-session";
import { readFoundationServerUser } from "@/lib/foundation/server-session";
import {
  readRestoredOwnerDashboard,
  restoredDashboardResults,
} from "@/lib/foundation/owner-dashboard-server";
import {
  readMyVerificationSummary,
  unbadgedBusinessCounts,
} from "@/lib/foundation/verification-summary";
import {
  countExpiringSoon,
  groupDashboardItems,
  isLiveEvent,
  replacedRejectedIds,
} from "@/lib/dashboard/owner-post-items";

/** Supabase-shaped empty response for use as a fallback. */
/* eslint-disable @typescript-eslint/no-explicit-any */
const EMPTY_OK = { data: null, count: 0, error: null, status: 200, statusText: "OK" } as any;
const EMPTY_LIST_OK = {
  data: [] as never[],
  count: 0,
  error: null,
  status: 200,
  statusText: "OK",
} as any;
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Extract value from a settled promise, returning a fallback on rejection. */
function settled<T>(result: PromiseSettledResult<T>, fallback: T): T {
  return result.status === "fulfilled" ? result.value : fallback;
}

export const metadata = {
  title: "Dashboard",
  description: "Your VerifyMzansi dashboard: manage posts, enquiries and businesses in one place.",
};

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ suspended?: string | string[] }>;
}) {
  if ((await searchParams).suspended === "true") {
    const restriction = await readSelfReviewSession();
    if (!restriction) redirect("/error?reason=forbidden");
    if (restriction.status === "banned") redirect("/banned");
    if (restriction.status === "suspended" && restriction.ends_at)
      return <SuspensionNotice confirmedUntil={restriction.ends_at} />;
  }
  // The account the sign-in gate already verified for this request.
  const user = await readFoundationServerUser();

  if (!user) redirect("/login");

  const foundationDashboard = await readRestoredOwnerDashboard(user.id);

  const results = restoredDashboardResults(foundationDashboard);

  const profileResult = settled(results[0], EMPTY_OK);
  const verificationStepsResult = settled(results[1], EMPTY_LIST_OK);
  const ownerListingsResult = settled(results[2], EMPTY_LIST_OK);
  const unreadLeadsResult = settled(results[3], EMPTY_OK);
  const activeListingsResult = settled(results[4], EMPTY_OK);
  const activePromosResult = settled(results[5], EMPTY_OK);
  const rejectedListingsResult = settled(results[6], EMPTY_OK);
  const pendingModerationResult = settled(results[7], EMPTY_OK);
  const expiringListingsResult = settled(results[8], EMPTY_OK);
  const expiringPromosResult = settled(results[9], EMPTY_OK);
  const businessCountResult = settled(results[10], EMPTY_OK);
  const tourismBusinessCountResult = settled(results[11], EMPTY_OK);

  const profile = profileResult.data;
  const verificationSteps = verificationStepsResult.data;
  // Every section's posts, grouped as the My posts tabs group them. Only when
  // that read failed do the counts fall back to the snapshot's Market posts.
  const postItems = foundationDashboard.postItems;
  const postGroups = postItems ? groupDashboardItems(postItems) : null;
  const replacedRejected = postItems ? replacedRejectedIds(postItems) : new Set<string>();
  const activeListings = postGroups ? postGroups.active.length : activeListingsResult.count || 0;
  const unreadLeadCount = unreadLeadsResult.count || 0;
  const activePromos = activePromosResult.count || 0;
  // A rejected post the owner has already posted again needs no fixing.
  const rejectedListingCount = postGroups
    ? postGroups.rejected.filter((item) => !replacedRejected.has(item.id)).length
    : rejectedListingsResult.count || 0;
  const pendingModerationCount = postGroups
    ? postGroups.pending.length
    : pendingModerationResult.count || 0;
  const expiringListingCount = postItems
    ? countExpiringSoon(postItems, 7)
    : expiringListingsResult.count || 0;
  const expiringPromoCount = expiringPromosResult.count || 0;
  const businessCount = businessCountResult.count || 0;
  // Every business check, read once for this request (the badges card and the
  // nudge share it). Without it neither shows: nothing pending is never assumed.
  const badgeSummary =
    businessCount > 0 ? await readMyVerificationSummary().catch(() => null) : null;
  // Live businesses with neither the CIPC nor the Seen badge and nothing open.
  const unstickered = badgeSummary
    ? unbadgedBusinessCounts(badgeSummary)
    : { businesses: 0, tourism: 0 };
  const tourismEventsCount = activePromos + (tourismBusinessCountResult.count || 0);

  const verificationSummary = summarizeVerification(
    profile?.account_verification_status,
    verificationSteps
  );

  const trustLevel = computeTrustLevel(
    verificationSummary.accountVerificationStatus,
    undefined,
    profile?.account_status,
    { strikes: profile?.strikes ?? 0, legalHold: profile?.legal_hold ?? false }
  );

  const displayName = profile?.display_name || user.user_metadata?.display_name || "Member";
  // Greet the member by their own first name: the public name starts with an
  // initial ("T. Dlamini").
  const ownName = profile?.own_display_name?.trim() || profile?.legal_first_name?.trim() || "";
  const firstName = ownName ? ownName.split(/\s+/)[0] : displayName.split(" ")[0];
  const initials = displayName
    .split(" ")
    .map((part: string) => part[0] ?? "")
    .join("")
    .toUpperCase()
    .slice(0, 2);
  const avatarUrl: string | null = profile?.avatar_url ?? null;

  // Build posts for the mini listing manager (engagement already overlapped in readRestoredOwnerDashboard).
  const engagement = foundationDashboard.engagement;
  const posts: MiniListingPost[] = postItems
    ? postItems.map((item) => ({
        id: item.id,
        title: item.title,
        status: item.status,
        area: item.area,
        source: item.source,
        liveEvent: isLiveEvent(item),
        replaced: replacedRejected.has(item.id),
        photos: item.photos,
        view_count: engagement.get(item.id)?.views ?? item.view_count ?? null,
        expires_at: item.expires_at,
        deletes_at: item.deletes_at ?? null,
        created_at: item.created_at ?? new Date(0).toISOString(),
        updated_at: item.updated_at,
      }))
    : (ownerListingsResult.data ?? []).map(
        (l: {
          id: string;
          title: string | null;
          status: string;
          area?: string | null;
          photos?: string[] | null;
          view_count?: number | null;
          expires_at?: string | null;
          deletes_at?: string | null;
          created_at: string;
          updated_at?: string | null;
        }) => ({
          id: l.id,
          title: l.title,
          status: l.status,
          area: l.area,
          source: "listing" as const,
          photos: l.photos,
          view_count: engagement.get(l.id)?.views ?? l.view_count ?? null,
          expires_at: l.expires_at,
          deletes_at: l.deletes_at ?? null,
          created_at: l.created_at,
          updated_at: l.updated_at,
        })
      );

  // Verification chip helpers
  const isVerified = trustLevel >= 3;
  // The ID reviewed badge as the verification hub sees it (the business checks'
  // view when the owner has a business), so the greeting and the hub agree.
  const idReviewed = badgeSummary?.idReviewed ?? isVerified;
  const organisationAdminResult = settled(results[13], EMPTY_OK);
  const verificationLevel = getVerificationLevel({
    emailConfirmed: Boolean(user.email_confirmed_at),
    phoneApproved: (verificationSteps ?? []).some(
      (step: { step_type?: string; status?: string }) =>
        step.step_type === "phone" && step.status === "approved"
    ),
    identityVerified: isVerified,
    organisationAdministrator: (organisationAdminResult.count ?? 0) > 0,
  });
  const verStatus = verificationSummary.accountVerificationStatus;
  // VerificationStatusCard shows until the ID review is done. Its button is filled
  // (the main one) only while the member has a step to do; while the review is
  // in progress it is outlined, so the banner's New post stays the main button.
  const verificationStepFirst = verStatus === "incomplete" || verStatus === "rejected";
  const stepsRemaining = verificationSummary.stepsRemaining;
  const hasAnyPosts = posts.length > 0;
  const showDashboardOnboarding = !hasAnyPosts && businessCount === 0 && tourismEventsCount === 0;

  // Recent leads with the titles of the posts they are about
  const recentLeadRows = (
    (settled(results[14], EMPTY_LIST_OK).data ?? []) as Array<
      Omit<RecentLead, "title"> & { target_id: string }
    >
  ).slice(0, 3);
  const leadTitles = new Map<string, string>();
  for (const row of foundationDashboard.snapshot.recent_leads) {
    if (row.title) leadTitles.set(`${row.target_type}:${row.target_id}`, row.title);
  }
  const recentLeads: RecentLead[] = recentLeadRows.map((row) => ({
    ...row,
    title: leadTitles.get(`${row.target_type}:${row.target_id}`) ?? null,
  }));

  return (
    <div className="space-y-6">
      <EmailConfirmedToast />

      {/* ───── Greeting + primary actions ───── */}
      <BrandSurface
        as="header"
        className="flex flex-col gap-5 rounded-3xl px-5 pb-7 pt-6 sm:flex-row sm:items-end sm:justify-between sm:px-8 sm:pb-9 sm:pt-8"
      >
        <Image
          src={BRAND_SHIELD_LARGE_SRC}
          alt=""
          aria-hidden="true"
          width={160}
          height={160}
          unoptimized
          className="pointer-events-none absolute -right-6 -top-6 h-40 w-40 object-contain opacity-[0.12] sm:right-6 sm:top-1/2 sm:-translate-y-1/2 sm:opacity-20"
        />
        <div className="relative flex min-w-0 items-center gap-4">
          <Link
            href="/dashboard/profile"
            aria-label="My profile"
            className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-transparent"
          >
            <Avatar className="h-14 w-14 border-2 border-brand-gold sm:h-16 sm:w-16">
              {avatarUrl ? <AvatarImage src={avatarUrl} alt="" /> : null}
              <AvatarFallback className="bg-brand-gold text-base font-bold text-brand-gold-950">
                {initials}
              </AvatarFallback>
            </Avatar>
          </Link>
          <div className="min-w-0">
            <h1 className="break-words font-display text-[1.75rem] font-bold leading-tight tracking-tight text-white sm:text-[2.25rem]">
              Hi, <span className="gold-shine text-brand-gold-300">{firstName}</span>
            </h1>
            {idReviewed ? (
              <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 py-1 pl-1.5 pr-2.5 font-semibold text-white ring-1 ring-inset ring-white/15">
                  <VerifiedTick decorative onBrand className="h-4 w-4" />
                  <span>{VERIFICATION_LEVEL_LABELS[verificationLevel]}</span>
                </span>
              </p>
            ) : null}
          </div>
        </div>

        <div className="relative grid grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:pr-40">
          {/* One main action: while the member has an ID review step to do, the card's
              button is the main one and New post is outlined here. */}
          <Button
            asChild
            variant={verificationStepFirst ? "outline" : "trust-gold"}
            className={cn(
              "h-11 gap-1.5 rounded-full px-5 font-semibold",
              verificationStepFirst ? brandOutlineButtonClassName : brandGoldButtonClassName
            )}
          >
            <Link href="/post/create">
              <Plus aria-hidden="true" className="h-4 w-4" />
              New post
            </Link>
          </Button>
          <Button
            asChild
            variant="outline"
            className={cn("h-11 gap-1.5 rounded-full px-5", brandOutlineButtonClassName)}
          >
            <Link href="/dashboard/listings">
              <LayoutList aria-hidden="true" className="h-4 w-4 text-brand-gold-300" />
              My posts
            </Link>
          </Button>
        </div>
      </BrandSurface>

      <VerificationStatusCard
        status={verStatus}
        stepsRemaining={stepsRemaining}
        steps={verificationSteps}
      />

      <DashboardLiveLeadAlerts
        liveListings={activeListings}
        businesses={businessCount}
        activePromos={tourismEventsCount}
        initialUnreadLeadCount={unreadLeadCount}
        rejectedListingCount={rejectedListingCount}
        pendingModerationCount={pendingModerationCount}
        expiringListingCount={expiringListingCount}
        expiringPromoCount={expiringPromoCount}
        verificationStatus={verificationSummary.accountVerificationStatus}
        stepsRemaining={stepsRemaining}
        includeVerification={false}
        unstickeredBusinessCount={idReviewed ? unstickered.businesses : 0}
        unstickeredTourismCount={idReviewed ? unstickered.tourism : 0}
        unstickeredBusinessHref="/verification"
      />

      {badgeSummary ? <YourPatches summary={badgeSummary} idReviewed={idReviewed} /> : null}

      {/* ───── Main content ───── */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-6">
          {showDashboardOnboarding ? (
            <DashboardOnboarding
              isVerified={isVerified}
              verificationStatus={verificationSummary.accountVerificationStatus}
              hasListings={hasAnyPosts}
              hasBusinesses={businessCount > 0}
            />
          ) : (
            <ListingManagerMini posts={posts} marketOnly={!postItems} />
          )}
          {showDashboardOnboarding && recentLeads.length === 0 ? null : (
            <RecentLeads leads={recentLeads} hasPosts={hasAnyPosts} />
          )}
        </div>

        <aside aria-label="More for your account" className="min-w-0 space-y-6">
          <IntroductoryTrialCard foundationClaim={foundationDashboard.introTrial} />
          <Suspense fallback={null}>
            <PartnerCodeBox />
          </Suspense>
          <QuickLinks />
        </aside>
      </div>
    </div>
  );
}
