/**
 * Normalize media URLs stored in the database.
 *
 * Uploaded media may be stored with:
 *   1. An R2 S3-compatible URL (requires auth, not publicly accessible)
 *   2. A custom-domain URL like https://media.verifymzansi.com/…
 *
 * Delivery strategy:
 *   - Videos are served DIRECTLY from the R2 public custom domain
 *     (media.verifymzansi.com) — edge-cached by Cloudflare with native HTTP
 *     Range support and zero Worker hop. Videos have no responsive variants,
 *     so the proxy added latency without adding value.
 *   - Images stay on the local media-proxy route (/api/media/serve/…), which
 *     serves responsive WebP copies of media/<uuid> photos
 *     (….w400.webp/.w800.webp/.w1600.webp), falling back to the photo when a
 *     copy is missing, plus SVG hardening.
 */

/** The media host's address (NEXT_PUBLIC_MEDIA_URL, read at call time), without a trailing slash. */
export function mediaBaseUrl() {
  return (process.env.NEXT_PUBLIC_MEDIA_URL || "https://media.verifymzansi.com").replace(
    /\/+$/,
    ""
  );
}

const PROXY_PREFIX = "/api/media/serve/";
const KNOWN_MEDIA_HOSTS = new Set(["media.verifymzansi.com", "media-staging.verifymzansi.com"]);

const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "ogg", "mov"]);

/**
 * Videos play straight from the media host only when it is the real one; the
 * local test copy (media under the app's own /e2e-media, which serves no
 * files uploaded after its build) plays them through the media route.
 */
function isDirectVideoHost(base: string): boolean {
  try {
    return KNOWN_MEDIA_HOSTS.has(new URL(base).hostname);
  } catch {
    return false;
  }
}

/**
 * Returns true when a URL points to a platform-controlled media host.
 * Used by create/update validators before persisting media references.
 */
export function isTrustedPlatformMediaUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const appUrl = process.env.NEXT_PUBLIC_APP_URL;
    const appHostname = appUrl ? new URL(appUrl).hostname : null;
    // Only this project's own storage: any other *.supabase.co or R2 account
    // is attacker-controllable, and its content could change after review.
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseHostname = supabaseUrl ? new URL(supabaseUrl).hostname : null;
    const r2AccountId = process.env.R2_ACCOUNT_ID;
    return (
      parsed.hostname === "media.verifymzansi.com" ||
      (Boolean(r2AccountId) && parsed.hostname === `${r2AccountId}.r2.cloudflarestorage.com`) ||
      (supabaseHostname !== null && parsed.hostname === supabaseHostname) ||
      ((process.env.PLAYWRIGHT_TEST_MODE === "1" ||
        process.env.NEXT_PUBLIC_PLAYWRIGHT_TEST_MODE === "1") &&
        appHostname !== null &&
        parsed.hostname === appHostname)
    );
  } catch {
    return false;
  }
}

/**
 * Check if a URL or key points to a video file based on extension.
 */
function isVideoUrl(url: string): boolean {
  const ext = url.split(/[?#]/)[0].split(".").pop()?.toLowerCase() ?? "";
  return VIDEO_EXTENSIONS.has(ext);
}

/**
 * Extract the storage key from various URL formats.
 * Returns null if the URL doesn't match any known pattern.
 */
export function extractMediaStorageKey(url: string): string | null {
  // Stored raw key (without a URL)
  if (url.startsWith("media/")) {
    return url;
  }

  // Already using the proxy route — extract key after prefix
  if (url.startsWith(PROXY_PREFIX)) {
    return url.slice(PROXY_PREFIX.length);
  }

  // Custom-domain media URL
  const mediaBase = mediaBaseUrl();
  if (url.startsWith(mediaBase + "/")) {
    return url.slice(mediaBase.length + 1);
  }

  // Absolute URL handling for app/proxy/media/R2 hosts
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.replace(/^\/+/, "");
    // Preserve fragments (notably #light on posted videos) consistently across
    // prefix-matched and URL-parsed hosts.
    const hash = parsed.hash;

    if (parsed.pathname.startsWith(PROXY_PREFIX)) {
      return parsed.pathname.slice(PROXY_PREFIX.length) + hash;
    }

    if (KNOWN_MEDIA_HOSTS.has(parsed.hostname)) {
      return pathname ? pathname + hash : null;
    }

    if (parsed.hostname.endsWith(".r2.cloudflarestorage.com")) {
      return pathname ? pathname + hash : null;
    }
  } catch {
    // Not an absolute URL format we can parse.
  }

  return null;
}

/**
 * Rewrite a media URL for delivery:
 * - Videos → direct R2 custom-domain URL (edge-cached, native Range support,
 *   no Worker hop).
 * - Images → media proxy for responsive copies and ETag/304 caching (a missing
 *   `media/<uuid>.w<N>.webp` copy falls back to the photo).
 *
 * Returns the original string unchanged if it doesn't match any known pattern.
 */
export function normalizeMediaUrl(url: string | null | undefined): string {
  if (!url) return "";

  const key = extractMediaStorageKey(url);

  // Not a recognized media URL — return as-is
  if (key === null) return url;

  if (isVideoUrl(key)) {
    return `${mediaBaseUrl()}/${key}`;
  }

  return `${PROXY_PREFIX}${key}`;
}

/**
 * Normalize a media URL specifically for video playback.
 * Serves directly from the R2 custom domain (edge-cached, native HTTP Range
 * support).
 */
export function normalizeVideoUrl(url: string | null | undefined): string {
  if (!url) return "";

  const key = extractMediaStorageKey(url);
  if (key === null) return url;

  const base = mediaBaseUrl();
  return isDirectVideoHost(base) ? `${base}/${key}` : `${PROXY_PREFIX}${key}`;
}

/**
 * Normalize an array of media URLs.
 */
export function normalizeMediaUrls(urls: string[]): string[] {
  return urls.map(normalizeMediaUrl);
}

/**
 * Return the CDN-addressable URL for a media storage key.
 * This URL can be used with Cloudflare Image Resizing or as a direct
 * source in `<Image>` components. Falls back to the proxy path if the
 * key cannot be resolved.
 */
export function getMediaCdnUrl(keyOrUrl: string): string {
  const key = extractMediaStorageKey(keyOrUrl);
  if (!key) return keyOrUrl;
  return `https://${mediaBaseUrl().replace(/^https?:\/\//, "")}/${key}`;
}
