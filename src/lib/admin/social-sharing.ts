/**
 * The staff social sharing tool (/admin/social-sharing; approved by the owner
 * on 6 December 2026): links and a ready caption for posting a shared post on
 * VerifyMzansi's own Facebook, Instagram, TikTok and YouTube accounts.
 * Browser-safe: no secrets, no reads.
 */
import { formatSaLongDate, formatSaShortDate } from "@/lib/utils/format";

/** Our four accounts, in the order the page shows them. The ids are the
 * database's (20261206092356_social_share_postings.sql) and the utm_source. */
export const SOCIAL_PLATFORMS = [
  { id: "facebook", label: "Facebook" },
  { id: "instagram", label: "Instagram" },
  { id: "tiktok", label: "TikTok" },
  { id: "youtube", label: "YouTube" },
] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number]["id"];
export const SOCIAL_PLATFORM_IDS = SOCIAL_PLATFORMS.map((platform) => platform.id) as [
  SocialPlatform,
  ...SocialPlatform[],
];

export function socialPlatformLabel(platform: SocialPlatform): string {
  return SOCIAL_PLATFORMS.find((item) => item.id === platform)?.label ?? platform;
}

export const SOCIAL_AREA_LABELS = {
  market: "Mzansi Market",
  business: "Mzansi Business",
  tourism_events: "Tourism & Events",
} as const;
export type SocialArea = keyof typeof SOCIAL_AREA_LABELS;

/** The campaign every customer post shared on our accounts carries. */
const SOCIAL_CAMPAIGN = "customer-post";

/** The site's public address, without a trailing slash. */
function socialSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "https://verifymzansi.com").replace(/\/+$/, "");
}

/**
 * The post's absolute public address for one of our accounts:
 * `<site><path>?utm_source=<platform>&utm_medium=social&utm_campaign=customer-post`
 * (src/lib/analytics/acquisition.ts counts utm_medium=social as SOCIAL).
 */
export function socialPostLink(
  publicPath: string,
  platform: SocialPlatform,
  site = socialSiteUrl()
) {
  const url = new URL(publicPath, `${site}/`);
  url.search = new URLSearchParams({
    utm_source: platform,
    utm_medium: "social",
    utm_campaign: SOCIAL_CAMPAIGN,
  }).toString();
  return url.href;
}

/**
 * Words VerifyMzansi never uses about a business or post (social media guide,
 * "Wording"): it does not vouch for posts on its social media. A caption
 * keeps the poster's own title and town exactly as posted; when they use one
 * of these words, the card asks staff to check the caption reads as the
 * poster's words. Matched as whole words, in any case.
 */
export const CAPTION_CAUTION_WORDS = [
  "verified",
  "trusted",
  "trustworthy",
  "guaranteed",
  "guarantee",
  "guarantees",
  "safe",
  "safer",
  "safest",
] as const;
const CAUTION = new RegExp(`\\b(?:${CAPTION_CAUTION_WORDS.join("|")})\\b`, "gi");

/** The caution words a text uses, lower case, each once, in order. */
export function cautionWords(text: string | null): string[] {
  if (!text) return [];
  return [...new Set((text.match(CAUTION) ?? []).map((word) => word.toLowerCase()))];
}

/** "6 Dec 2026", in South African time. */
function saDayMonthYear(date: Date | string): string {
  const short = formatSaShortDate(date);
  if (!short) return "";
  return `${short.split(" ").slice(1).join(" ")} ${formatSaLongDate(date).split(" ").pop()}`;
}

/** Ends a part without trailing spaces or separator-like punctuation that
 * would sit before a separator (", ·"); a full stop (an abbreviation such as
 * "Co."), question or exclamation mark stays, so the poster's words are kept. */
function tidy(value: string | null): string | null {
  const text = value?.replace(/[\s,;:·|\-–—]+$/u, "").trim();
  return text || null;
}

export type SocialCaptionInput = {
  title: string;
  area: SocialArea;
  /** The town or city the post's public page shows. */
  city: string | null;
  /** The price as the post's page words it ("R850", "From R850 per night",
   * "Free"), or null when it shows none or "Price on request". */
  price: string | null;
  /** The day the price was read: captions date their prices ("Price as at"). */
  priceOn: Date | string;
};

export type CaptionCaution = { field: "title" | "town"; word: string };

/**
 * The ready caption: title · area · town · price (as at the day), then
 * "Listed on VerifyMzansi: <link>". The poster's title and town are used
 * exactly as posted, never edited; `cautions` names any word in them that
 * VerifyMzansi never uses about a post, so the card can ask staff to check.
 */
export function buildSocialCaption(input: SocialCaptionInput, link: string) {
  const price = tidy(input.price);
  const parts = [
    tidy(input.title),
    SOCIAL_AREA_LABELS[input.area],
    tidy(input.city),
    price && `${price} (price as at ${saDayMonthYear(input.priceOn)})`,
  ].filter((part): part is string => Boolean(part));
  const cautions: CaptionCaution[] = [
    ...cautionWords(input.title).map((word) => ({ field: "title" as const, word })),
    ...cautionWords(input.city).map((word) => ({ field: "town" as const, word })),
  ];
  const body = parts.join(" · ");
  const stop = /[.!?]$/u.test(body) ? "" : ".";
  return { caption: `${body}${stop} Listed on VerifyMzansi: ${link}`, cautions };
}

/** The card's note for one caution word. */
export function captionCautionNote({ field, word }: CaptionCaution) {
  return `This ${field} uses '${word}'. We never call a business or post ${word} ourselves: check the caption reads as the poster's words, or write your own.`;
}

/** Where a post was marked as posted on one of our accounts. */
export type PostingMark = { postedAt: string; by: string | null; byMe: boolean };

/** "Posted on Facebook, Sun 6 Dec 2026, by you". */
export function postedLine(platform: SocialPlatform, mark: PostingMark) {
  const by = mark.byMe ? "you" : mark.by;
  const day = `${formatSaShortDate(mark.postedAt)} ${formatSaLongDate(mark.postedAt).split(" ").pop()}`;
  return `Posted on ${socialPlatformLabel(platform)}, ${day}${by ? `, by ${by}` : ""}`;
}

/** A download name for one of the post's files, without an extension (the
 * media route adds the file type's own, `?download=`):
 * "ridges-village-cabin-stay-photo-1". */
export function socialDownloadName(title: string, kind: "photo" | "video", position: number) {
  const slug =
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || "verifymzansi-post";
  return `${slug}-${kind}-${position}`;
}
