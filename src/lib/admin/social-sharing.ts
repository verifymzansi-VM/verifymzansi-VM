/**
 * The staff social sharing tool (/admin/social-sharing; approved by the owner
 * on 6 December 2026): links and a ready caption for posting a shared post on
 * VerifyMzansi's own Facebook, Instagram, TikTok and YouTube accounts.
 * Browser-safe: no secrets, no reads.
 */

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
 * Words a caption never uses about a business or post: VerifyMzansi does not
 * vouch for posts on its social media. Matched as whole words, in any case.
 */
export const CAPTION_FORBIDDEN_WORDS = ["verified", "trusted", "guaranteed", "safe"] as const;
const FORBIDDEN = new RegExp(`\\b(?:${CAPTION_FORBIDDEN_WORDS.join("|")})\\b`, "gi");

/** The text without the forbidden words, and which ones were left out. */
export function withoutForbiddenWords(text: string): { text: string; removed: string[] } {
  const removed = [...new Set((text.match(FORBIDDEN) ?? []).map((word) => word.toLowerCase()))];
  if (!removed.length) return { text: text.trim(), removed };
  const cleaned = text
    .replace(FORBIDDEN, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—:·,|]+|[\s\-–—:·,|]+$/g, "")
    .trim();
  return { text: cleaned, removed };
}

export type SocialCaptionInput = {
  title: string;
  area: SocialArea;
  /** The town or city the post's public page shows. */
  city: string | null;
  /** The price as the post's page words it ("R850", "From R850 per night",
   * "Free"), or null when it shows none or "Price on request". */
  price: string | null;
};

/**
 * The ready caption: title · area · city · price, then
 * "Listed on VerifyMzansi: <link>". Words that would call the post verified,
 * trusted, guaranteed or safe are left out (`removed` names them, so the page
 * can say so).
 */
export function buildSocialCaption(input: SocialCaptionInput, link: string) {
  const removed = new Set<string>();
  const clean = (value: string | null) => {
    if (!value) return null;
    const result = withoutForbiddenWords(value);
    result.removed.forEach((word) => removed.add(word));
    return result.text || null;
  };
  const parts = [
    clean(input.title),
    SOCIAL_AREA_LABELS[input.area],
    clean(input.city),
    clean(input.price),
  ].filter((part): part is string => Boolean(part));
  return {
    caption: `${parts.join(" · ")}. Listed on VerifyMzansi: ${link}`,
    removed: [...removed],
  };
}

/** A download name for one of the post's files, without an extension (the
 * browser adds the file type's own): "ridges-village-cabin-stay-photo-1". */
export function socialDownloadName(title: string, kind: "photo" | "video", position: number) {
  const slug =
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || "verifymzansi-post";
  return `${slug}-${kind}-${position}`;
}
