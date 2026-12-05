export type OfficialSocialPlatform = "facebook" | "instagram" | "tiktok" | "youtube";

export type OfficialSocialLinkConfig = Partial<Record<OfficialSocialPlatform, string>>;

export interface OfficialSocialLink {
  key: OfficialSocialPlatform;
  /** The platform's name, e.g. "Instagram". */
  label: string;
  /** Our account name on that platform, as people see it there. */
  handle: string;
  href: string;
}

/** VerifyMzansi's official accounts, used unless the environment sets another URL. */
export const OFFICIAL_SOCIAL_LINK_DEFAULTS: Readonly<Record<OfficialSocialPlatform, string>> = {
  facebook: "https://www.facebook.com/profile.php?id=61578385445302",
  instagram: "https://www.instagram.com/verify.mzansi/",
  tiktok: "https://www.tiktok.com/@verifymzansi",
  youtube: "https://www.youtube.com/@verifymzansi",
};

const OFFICIAL_SOCIAL_PLATFORMS: ReadonlyArray<{
  key: OfficialSocialPlatform;
  label: string;
  handle: string;
}> = [
  { key: "facebook", label: "Facebook", handle: "VerifyMzansi" },
  { key: "instagram", label: "Instagram", handle: "@verify.mzansi" },
  { key: "tiktok", label: "TikTok", handle: "@verifymzansi" },
  { key: "youtube", label: "YouTube", handle: "@VerifyMzansi" },
];

function normalizeUrl(value?: string): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function getOfficialSocialLinks(config: OfficialSocialLinkConfig): OfficialSocialLink[] {
  return OFFICIAL_SOCIAL_PLATFORMS.flatMap(({ key, label, handle }) => {
    const href = normalizeUrl(config[key]);
    return href ? [{ key, label, handle, href }] : [];
  });
}

export function getOfficialSocialSameAs(config: OfficialSocialLinkConfig): string[] {
  return getOfficialSocialLinks(config).map((link) => link.href);
}
