import "server-only";
import { cache } from "react";

import {
  checkPriority,
  deriveCheckStatus,
  type BusinessCheckSummary,
  type CheckStatus,
  type VerificationSummary,
} from "@/lib/business-verification/check-status";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import type { FoundationRefusal } from "./owner-route";
import { FoundationStaffCommandError } from "./staff-command";
import { readMyBusinessChecks } from "./business-seen";
import { listRestoredOwnerPosts } from "./restored-owner-posts";
import { readFoundationServerSession } from "./server-session";

export type { VerificationSummary };

/** Businesses shown on the hub; the rest are on My posts. */
const SUMMARY_SHOWN = 10;
/** Businesses whose checks are read (to sort the shown ones). Owners rarely have more. */
const SUMMARY_READ = 20;

const NOT_ELIGIBLE = new Set(["draft", "rejected", "archived"]);

/**
 * Every business check of the signed-in owner, in summary fields only (no
 * messages, documents or representative details). Throws when any read
 * fails, so a caller never shows "nothing pending" by mistake.
 */
export async function buildVerificationSummary(
  api: FoundationAuthenticatedApi,
  now: number = Date.now()
): Promise<VerificationSummary> {
  const [businessesList, listings] = await Promise.all([
    listRestoredOwnerPosts(api, "business"),
    listRestoredOwnerPosts(api, "listing"),
  ]);
  const posts = [
    ...businessesList,
    ...listings.filter((p) => p.kind === "listing" && p.status === "live"),
  ];
  const eligible = posts.filter((post) => !post.deletes_at && !NOT_ELIGIBLE.has(post.status));
  const read = eligible.slice(0, SUMMARY_READ);
  const checks = await Promise.all(read.map((post) => readMyBusinessChecks(api, post.id)));
  const businesses = read.map((post, index) => {
    const { business, stickers, cases } = checks[index];
    return {
      listing: post.kind === "listing",
      tourism: post.kind === "business" && post.area === "tourism_events",
      id: post.id,
      name: business.name?.trim() || post.content.title?.trim() || "Your business",
      public: post.status === "live",
      cipc: deriveCheckStatus(stickers, cases, "cipc", now),
      seen: deriveCheckStatus(stickers, cases, "seen", now),
    };
  });
  const rank = (b: BusinessCheckSummary) => Math.min(checkPriority(b.cipc), checkPriority(b.seen));
  const sorted = businesses
    .map((business, index) => ({ business, index }))
    .sort((a, b) => rank(a.business) - rank(b.business) || a.index - b.index)
    .map(({ business }) => business);
  return {
    idReviewed: checks.length ? checks.some((c) => c.stickers.idReviewed) : null,
    total: eligible.length,
    businesses: sorted.slice(0, SUMMARY_SHOWN),
  };
}

/** The signed-in owner's summary, read once per request (dashboard card and nudge share it). */
export const readMyVerificationSummary = cache(async (): Promise<VerificationSummary> => {
  const { api } = await readFoundationServerSession();
  return buildVerificationSummary(api);
});

/** Live businesses that hold neither business badge and have nothing open: the dashboard nudge. */
export function unbadgedBusinessIds(summary: VerificationSummary): string[] {
  return unbadgedBusinesses(summary).map((b) => b.id);
}

function unbadgedBusinesses(summary: VerificationSummary) {
  const idle = (s: CheckStatus) => !s.earned && s.state !== "in_review" && s.state !== "needs_you";
  return summary.businesses.filter((b) => !b.listing && b.public && idle(b.cipc) && idle(b.seen));
}

/** The nudge's counts, split as the dashboard tiles split them: Mzansi
 * Business businesses and Tourism & Events venues. */
export function unbadgedBusinessCounts(summary: VerificationSummary) {
  const all = unbadgedBusinesses(summary);
  const tourism = all.filter((b) => b.tourism).length;
  return { businesses: all.length - tourism, tourism };
}

/** A suspended or banned account (42501) cannot apply; the hub says so plainly. */
export function summaryRefusal(error: unknown): FoundationRefusal | null {
  if (error instanceof FoundationStaffCommandError && error.status === 403)
    return {
      status: 403,
      error: "Your account can't apply for badges right now.",
      reason: "account_restricted",
    };
  return null;
}
