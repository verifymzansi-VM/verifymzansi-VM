/**
 * Sharing a post on VerifyMzansi's social media (social media plan, WP5).
 *
 * The posting terms versions that offer sharing: the ones with the section
 * "Sharing your post on our social media" (social-share). The database has the
 * same list (internal.social_share_terms_versions(), database update
 * 20261205214500_post_social_share_choice.sql). A later version that keeps the
 * section is added here and there in the release that publishes it; otherwise
 * Yes is refused after its switch. The test of this file compares the list
 * with the catalogue.
 */
export const SOCIAL_SHARE_TERMS_VERSIONS: readonly string[] = ["posting-v8"];

/** Whether the loaded posting terms offer the sharing question. */
export function socialShareOffered(version: string | null | undefined): boolean {
  return !!version && SOCIAL_SHARE_TERMS_VERSIONS.includes(version);
}

/** The question's wording (plan 6.3), shown on the create forms, in copy mode
 * and repeated by the dashboard control. */
export const SOCIAL_SHARE_WORDING = {
  legend: "Share this post on our social media?",
  help: "We may share this post's photos, videos and details on VerifyMzansi's Facebook, Instagram, TikTok and YouTube to help more people find you. We never add your phone number, ID or home address. These platforms store content outside South Africa. Say yes only if everyone shown in your photos and videos has agreed. You can change this later in your dashboard.",
  yes: "Yes, you may share it",
  no: "No, keep it on VerifyMzansi only",
  error: "Choose yes or no to continue.",
  link: "How sharing works",
  linkHref: "/terms#social-share",
} as const;

/**
 * The version of the question's wording. Every recorded answer stores it, so
 * the record shows what the poster saw. Change it whenever the wording above
 * changes: the test of this file compares SOCIAL_SHARE_WORDING_SHA256 with the
 * wording and fails until both are updated together.
 */
export const SOCIAL_SHARE_WORDING_VERSION = "social-share-2026-12";
/** SHA-256 (base64url) of JSON.stringify(SOCIAL_SHARE_WORDING) (see the test). */
export const SOCIAL_SHARE_WORDING_SHA256 = "O1sksS3Dx7pF23vM4xQ7cLP0-wj8zz9lS0QMHbXLios";

/** The answer a create form sends with a new post. */
export type SocialShareAnswer = { granted: boolean; wording_version: string };
