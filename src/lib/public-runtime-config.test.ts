import { afterEach, describe, expect, it, vi } from "vitest";
import { OFFICIAL_SOCIAL_LINK_DEFAULTS } from "@/lib/official-social-links";
import {
  PUBLIC_RUNTIME_CONFIG_ELEMENT_ID,
  getPublicRuntimeConfig,
  getServerPublicRuntimeConfig,
} from "@/lib/public-runtime-config";

const SOCIAL_ENV_KEYS = [
  "NEXT_PUBLIC_VERIFYMZANSI_FACEBOOK_URL",
  "NEXT_PUBLIC_VERIFYMZANSI_INSTAGRAM_URL",
  "NEXT_PUBLIC_VERIFYMZANSI_TIKTOK_URL",
  "NEXT_PUBLIC_VERIFYMZANSI_YOUTUBE_URL",
] as const;

function clearSocialEnv() {
  for (const key of SOCIAL_ENV_KEYS) vi.stubEnv(key, "");
}

describe("public runtime config", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.unstubAllEnvs();
  });

  it("reads values from process env on the server", () => {
    clearSocialEnv();
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://example.com");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://demo.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "site-key");
    vi.stubEnv("NEXT_PUBLIC_CF_IMAGE_RESIZING", "true");
    vi.stubEnv("NEXT_PUBLIC_VERIFYMZANSI_FACEBOOK_URL", "https://facebook.com/verifymzansi");
    vi.stubEnv("NEXT_PUBLIC_VERIFYMZANSI_INSTAGRAM_URL", "https://instagram.com/override/");

    expect(getServerPublicRuntimeConfig()).toEqual({
      appUrl: "https://example.com",
      supabaseUrl: "https://demo.supabase.co",
      supabaseAnonKey: "anon-key",
      turnstileSiteKey: "site-key",
      cfImageResizing: true,
      officialSocialLinks: {
        facebook: "https://facebook.com/verifymzansi",
        instagram: "https://instagram.com/override/",
        tiktok: OFFICIAL_SOCIAL_LINK_DEFAULTS.tiktok,
        youtube: OFFICIAL_SOCIAL_LINK_DEFAULTS.youtube,
      },
    });
  });

  it("uses the official accounts when no social URL is set", () => {
    clearSocialEnv();
    expect(getServerPublicRuntimeConfig().officialSocialLinks).toEqual(
      OFFICIAL_SOCIAL_LINK_DEFAULTS
    );
  });

  it("ignores social URLs that are not valid https URLs", () => {
    clearSocialEnv();
    vi.stubEnv("NEXT_PUBLIC_VERIFYMZANSI_FACEBOOK_URL", "   ");
    vi.stubEnv("NEXT_PUBLIC_VERIFYMZANSI_INSTAGRAM_URL", "not a url");
    vi.stubEnv("NEXT_PUBLIC_VERIFYMZANSI_TIKTOK_URL", "http://www.tiktok.com/@other");
    vi.stubEnv("NEXT_PUBLIC_VERIFYMZANSI_YOUTUBE_URL", "javascript:alert(1)");

    expect(getServerPublicRuntimeConfig().officialSocialLinks).toEqual(
      OFFICIAL_SOCIAL_LINK_DEFAULTS
    );
  });

  it("no longer reads X or LinkedIn URLs", () => {
    vi.stubEnv("NEXT_PUBLIC_VERIFYMZANSI_X_URL", "https://x.com/verifymzansi");
    vi.stubEnv("NEXT_PUBLIC_VERIFYMZANSI_LINKEDIN_URL", "https://linkedin.com/company/vm");

    expect(Object.keys(getServerPublicRuntimeConfig().officialSocialLinks)).toEqual([
      "facebook",
      "instagram",
      "tiktok",
      "youtube",
    ]);
  });

  it("falls back to DOM data when the client bundle env is missing", () => {
    // Clear any env vars that CI may inject (e.g. NEXT_PUBLIC_SUPABASE_*)
    // so the merge logic genuinely falls through to DOM values.
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_CF_IMAGE_RESIZING", "");
    clearSocialEnv();

    document.body.innerHTML = `
      <div
        id="${PUBLIC_RUNTIME_CONFIG_ELEMENT_ID}"
        data-app-url="https://runtime.example.com"
        data-supabase-url="https://runtime.supabase.co"
        data-supabase-anon-key="runtime-anon"
        data-turnstile-site-key="runtime-site-key"
        data-cf-image-resizing="false"
        data-social-facebook-url="https://facebook.com/runtime"
        data-social-instagram-url="https://instagram.com/runtime/"
      ></div>
    `;

    expect(getPublicRuntimeConfig()).toEqual({
      appUrl: "https://runtime.example.com",
      supabaseUrl: "https://runtime.supabase.co",
      supabaseAnonKey: "runtime-anon",
      turnstileSiteKey: "runtime-site-key",
      cfImageResizing: false,
      officialSocialLinks: {
        facebook: "https://facebook.com/runtime",
        instagram: "https://instagram.com/runtime/",
        tiktok: OFFICIAL_SOCIAL_LINK_DEFAULTS.tiktok,
        youtube: OFFICIAL_SOCIAL_LINK_DEFAULTS.youtube,
      },
    });
  });

  it("uses the built-in account when a page attribute holds a malformed URL", () => {
    clearSocialEnv();
    document.body.innerHTML = `
      <div
        id="${PUBLIC_RUNTIME_CONFIG_ELEMENT_ID}"
        data-social-facebook-url="not a url"
        data-social-instagram-url="http://www.instagram.com/other/"
        data-social-tiktok-url="javascript:alert(1)"
        data-social-youtube-url="   "
      ></div>
    `;

    expect(getPublicRuntimeConfig().officialSocialLinks).toEqual(OFFICIAL_SOCIAL_LINK_DEFAULTS);
  });

  it("prefers compiled env values when they are available", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://env.example.com");
    document.body.innerHTML = `
      <div id="${PUBLIC_RUNTIME_CONFIG_ELEMENT_ID}" data-app-url="https://runtime.example.com"></div>
    `;

    expect(getPublicRuntimeConfig().appUrl).toBe("https://env.example.com");
  });
});
