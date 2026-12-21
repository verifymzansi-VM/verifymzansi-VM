"use client";

import Link from "next/link";
import { useCanFreeClaims } from "@/components/admin/queue-claims";
import { formatSaShortDate } from "@/lib/utils/format";
import type { ModerationItem } from "./moderation-preview-panel";

const ID_CHECK = {
  accepted: "ID checked",
  pending: "ID check waiting",
  none: "No ID check",
} as const;

/** The seller's history and the post's social sharing answer, for the reviewer. */
export function SellerFacts({ item }: { item: ModerationItem }) {
  // Governors and admins: the staff who may open Accounts.
  const senior = useCanFreeClaims();
  const facts = item.seller_facts;
  if (!facts) return null;
  const rows: Array<[string, string, boolean?]> = [
    ["ID check", ID_CHECK[facts.id_check], facts.id_check !== "accepted"],
    ["Joined", formatSaShortDate(facts.joined_at)],
    ["Live posts", String(facts.live_posts)],
    ["Times rejected", String(facts.rejections), facts.rejections > 0],
    [
      "Reports",
      `${facts.open_reports} open, ${facts.upheld_reports} upheld`,
      facts.open_reports + facts.upheld_reports > 0,
    ],
    [
      "Restrictions now",
      facts.restrictions === 0 ? "None" : String(facts.restrictions),
      facts.restrictions > 0,
    ],
    [
      "Share on our social media",
      facts.social_share === null ? "Not asked" : facts.social_share ? "Yes" : "No",
    ],
  ];
  return (
    <div className="space-y-2 text-sm">
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1">
        {rows.map(([label, value, attention]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className={attention ? "font-semibold text-foreground" : "text-foreground"}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {senior && item.owner_id && (
        <Link
          href={`/admin/accounts?account=${item.owner_id}`}
          target="_blank"
          className="font-medium underline underline-offset-2"
        >
          Open account
          <span className="sr-only"> (opens in a new tab)</span>
        </Link>
      )}
    </div>
  );
}
