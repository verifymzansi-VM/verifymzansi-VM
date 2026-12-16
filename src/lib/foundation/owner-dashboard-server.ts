import "server-only";
import { cache } from "react";
import { readFoundationServerSession } from "./server-session";
import {
  readFoundationOwnerDashboard,
  presentedDashboardProfile,
  dashboardVerificationSteps,
  dashboardPosts,
} from "./owner-dashboard";
import {
  listRestoredOwnerPosts,
  readRestoredOwnerPost,
  restoredOwnerPostRow,
} from "./restored-owner-posts";
import {
  applyDashboardExpiryStatus,
  buildDashboardItems,
  sortByNewest,
  type DashboardItem,
} from "@/lib/dashboard/owner-post-items";
import { readIntroTrial, restoredTrialClaim } from "./intro-trial";
import { restoredPostEngagement } from "./marketplace-server";
import type { FoundationAuthenticatedApi } from "./authenticated-api";

/** Lightweight dashboard snapshot for layout badges (avoids N+1 deletion dates,
 * intro trial, and engagement totals on non-overview dashboard sub-routes). */
export const readRestoredOwnerDashboardSnapshot = cache(async (accountId: string) => {
  const current = await readFoundationServerSession();
  if (current.user.id !== accountId) throw new Error("Dashboard account changed");
  const snapshot = await readFoundationOwnerDashboard(current.api, accountId);
  return {
    current,
    snapshot,
    verificationSteps: dashboardVerificationSteps(snapshot),
  };
});

/**
 * Every post of the owner in all three sections, built and grouped by the same
 * rules as My posts (src/lib/dashboard/owner-post-items.ts), so the overview's
 * counts match the My posts tabs.
 */
export async function readOwnerPostItems(
  api: FoundationAuthenticatedApi,
  accountId: string
): Promise<DashboardItem[]> {
  const [listings, businesses, events] = await Promise.all([
    listRestoredOwnerPosts(api, "listing"),
    listRestoredOwnerPosts(api, "business"),
    listRestoredOwnerPosts(api, "event"),
  ]);
  const rows = (posts: typeof listings) =>
    posts.map((post) => restoredOwnerPostRow(post, accountId));
  return sortByNewest(
    buildDashboardItems(rows(listings), rows(businesses), rows(events)).map((item) =>
      applyDashboardExpiryStatus(item)
    )
  );
}

export const readRestoredOwnerDashboard = cache(async (accountId: string) => {
  const { current, snapshot, verificationSteps } =
    await readRestoredOwnerDashboardSnapshot(accountId);
  // All sections. Only if that read fails does the overview fall back to the
  // snapshot's Market posts (postItems null), and then says so.
  const postItems = await readOwnerPostItems(current.api, accountId).catch(() => null);
  const rawPosts = postItems ? [] : dashboardPosts(snapshot);
  const ids = postItems ? postItems.map((post) => post.id) : rawPosts.map((post) => post.id);
  const [marketPosts, introTrial, engagement] = await Promise.all([
    withDeletionDates(current.api, rawPosts),
    // The trial card's record; without it the card shows nothing, as before.
    readIntroTrial(current.api).then(restoredTrialClaim, () => null),
    // View totals of the owner's publicly listed posts.
    Promise.resolve()
      .then(() => restoredPostEngagement(ids))
      .catch(() => new Map<string, { views: number; likes: number }>()),
  ]);
  return {
    snapshot,
    profile: presentedDashboardProfile(snapshot, current.account, current.user),
    verificationSteps,
    posts: marketPosts,
    postItems,
    introTrial,
    engagement,
  };
});
// The dashboard snapshot has no deletion date. Only an ended Market post (the
// snapshot lists at most 10 Market posts) has one, so read it for those from
// the owner's own post read. Without it the row shows no date.
const ENDED = new Set(["expired", "sold", "archived"]);
async function withDeletionDates<T extends { id: string; status: string }>(
  api: FoundationAuthenticatedApi,
  posts: T[]
): Promise<(T & { deletes_at: string | null })[]> {
  return Promise.all(
    posts.map(async (post) => {
      if (!ENDED.has(post.status)) return { ...post, deletes_at: null };
      const owned = await readRestoredOwnerPost(api, post.id).catch(() => null);
      return { ...post, deletes_at: owned?.deletes_at ?? null };
    })
  );
}
const fulfilled = <T>(data: T, count: number | null = null) => ({
  status: "fulfilled" as const,
  value: { data, count, error: null, status: 200, statusText: "OK" },
});
/** Presentation tuple consumed by the existing dashboard rendering. It is not
 * a database client and cannot issue a source-table query. */
export function restoredDashboardResults(
  value: Awaited<ReturnType<typeof readRestoredOwnerDashboard>>
) {
  const { snapshot: s, profile, verificationSteps, posts } = value;
  return [
    fulfilled(profile),
    fulfilled(verificationSteps),
    fulfilled(posts),
    fulfilled(null, s.unread_leads),
    fulfilled(null, s.counts.active_listings),
    fulfilled(null, s.counts.active_events),
    fulfilled(null, s.counts.rejected_listings),
    fulfilled(null, s.counts.pending_listings),
    fulfilled(null, s.counts.expiring_listings),
    fulfilled(null, s.counts.expiring_events),
    fulfilled(null, s.counts.businesses),
    fulfilled(null, s.counts.tourism_businesses),
    fulfilled(s.paid_plans),
    fulfilled(null, s.organisation_admin_count),
    fulfilled(s.recent_leads),
  ] as const;
}
