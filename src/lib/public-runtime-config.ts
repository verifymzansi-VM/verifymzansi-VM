import {
  OFFICIAL_SOCIAL_LINK_DEFAULTS,
  type OfficialSocialLinkConfig,
} from "@/lib/official-social-links";

export interface PublicRuntimeConfig {
  appUrl: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  turnstileSiteKey: string;
  cfImageResizing: boolean;
  officialSocialLinks: OfficialSocialLinkConfig;
}

export const PUBLIC_RUNTIME_CONFIG_ELEMENT_ID = "vmz-public-config";

function normalizeString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** An https URL, or undefined for an empty or malformed value. */
function normalizeHttpsUrl(value: unknown): string | undefined {
  const trimmed = normalizeString(value);
  if (!trimmed) {
    return undefined;
  }

  try {
    return new URL(trimmed).protocol === "https:" ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

function normalizeBoolean(value: unknown): boolean | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  if (value === "true") {
    return true;
  }

  if (value === "false") {
    return false;
  }

  return undefined;
}

function readEnvConfig(): Partial<PublicRuntimeConfig> {
  return {
    appUrl: normalizeString(process.env.NEXT_PUBLIC_APP_URL),
    supabaseUrl: normalizeString(process.env.NEXT_PUBLIC_SUPABASE_URL),
    supabaseAnonKey: normalizeString(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    turnstileSiteKey: normalizeString(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY),
    cfImageResizing: normalizeBoolean(process.env.NEXT_PUBLIC_CF_IMAGE_RESIZING),
    officialSocialLinks: {
      facebook: normalizeHttpsUrl(process.env.NEXT_PUBLIC_VERIFYMZANSI_FACEBOOK_URL),
      instagram: normalizeHttpsUrl(process.env.NEXT_PUBLIC_VERIFYMZANSI_INSTAGRAM_URL),
      tiktok: normalizeHttpsUrl(process.env.NEXT_PUBLIC_VERIFYMZANSI_TIKTOK_URL),
      youtube: normalizeHttpsUrl(process.env.NEXT_PUBLIC_VERIFYMZANSI_YOUTUBE_URL),
    },
  };
}

function readDomConfig(): Partial<PublicRuntimeConfig> {
  if (typeof document === "undefined") {
    return {};
  }

  const element = document.getElementById(PUBLIC_RUNTIME_CONFIG_ELEMENT_ID);
  if (!(element instanceof HTMLElement)) {
    return {};
  }

  return {
    appUrl: normalizeString(element.dataset.appUrl),
    supabaseUrl: normalizeString(element.dataset.supabaseUrl),
    supabaseAnonKey: normalizeString(element.dataset.supabaseAnonKey),
    turnstileSiteKey: normalizeString(element.dataset.turnstileSiteKey),
    cfImageResizing: normalizeBoolean(element.dataset.cfImageResizing),
    officialSocialLinks: {
      facebook: normalizeHttpsUrl(element.dataset.socialFacebookUrl),
      instagram: normalizeHttpsUrl(element.dataset.socialInstagramUrl),
      tiktok: normalizeHttpsUrl(element.dataset.socialTiktokUrl),
      youtube: normalizeHttpsUrl(element.dataset.socialYoutubeUrl),
    },
  };
}

function mergeConfig(
  envConfig: Partial<PublicRuntimeConfig>,
  domConfig: Partial<PublicRuntimeConfig>
): PublicRuntimeConfig {
  return {
    appUrl: envConfig.appUrl ?? domConfig.appUrl ?? "https://verifymzansi.com",
    supabaseUrl: envConfig.supabaseUrl ?? domConfig.supabaseUrl ?? "",
    supabaseAnonKey: envConfig.supabaseAnonKey ?? domConfig.supabaseAnonKey ?? "",
    turnstileSiteKey: envConfig.turnstileSiteKey ?? domConfig.turnstileSiteKey ?? "",
    cfImageResizing: envConfig.cfImageResizing ?? domConfig.cfImageResizing ?? false,
    // The official accounts are built in; a set environment value overrides one.
    officialSocialLinks: {
      facebook:
        envConfig.officialSocialLinks?.facebook ??
        domConfig.officialSocialLinks?.facebook ??
        OFFICIAL_SOCIAL_LINK_DEFAULTS.facebook,
      instagram:
        envConfig.officialSocialLinks?.instagram ??
        domConfig.officialSocialLinks?.instagram ??
        OFFICIAL_SOCIAL_LINK_DEFAULTS.instagram,
      tiktok:
        envConfig.officialSocialLinks?.tiktok ??
        domConfig.officialSocialLinks?.tiktok ??
        OFFICIAL_SOCIAL_LINK_DEFAULTS.tiktok,
      youtube:
        envConfig.officialSocialLinks?.youtube ??
        domConfig.officialSocialLinks?.youtube ??
        OFFICIAL_SOCIAL_LINK_DEFAULTS.youtube,
    },
  };
}

export function getServerPublicRuntimeConfig(): PublicRuntimeConfig {
  return mergeConfig(readEnvConfig(), {});
}

export function getPublicRuntimeConfig(): PublicRuntimeConfig {
  return mergeConfig(readEnvConfig(), readDomConfig());
}
