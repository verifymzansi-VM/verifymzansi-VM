import { extractMediaStorageKey, normalizeVideoUrl } from "../utils/media-url";

/**
 * A posted video's copies (video plan, phase 3), stored beside it so media
 * clean-up deletes them with it and its edge purge by prefix covers them:
 * - the light copy: 540p H.264/AAC, for phones on mobile data;
 * - the converted file ('hd'): an upload that broke the keep rule, converted
 *   to H.264/AAC, which replaces the original at the video's own key (the
 *   original was kept private until then).
 * The video copies Worker (workers/video-copies.ts) makes both after upload;
 * the database records them (update 20261201090000_video_light_copies.sql).
 */
const LIGHT_SUFFIX = ".light.mp4";
/** A posted video's own key: media/<uuid>. */
export const VIDEO_KEY = /^media\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export type VideoCopy = "light" | "hd";

/** The light copy's key, beside the video's own. */
export function lightCopyKey(objectKey: string): string {
  if (!VIDEO_KEY.test(objectKey)) throw new Error("Not a video key");
  return objectKey + LIGHT_SUFFIX;
}

/** The copy keys deleted with every media object (a missing one is harmless). */
export function videoCopyKeys(objectKey: string): string[] {
  return VIDEO_KEY.test(objectKey) ? [lightCopyKey(objectKey)] : [];
}

/**
 * The mark a posted video's address carries when the database says its light
 * copy exists (src/lib/foundation/public-media-url.ts foundationVideoUrl). It
 * is a fragment, so the browser never sends it and the edge caches the video
 * under its plain address.
 */
export const LIGHT_COPY_MARK = "#light";

/**
 * The light copy's address for a posted video's address that carries the
 * light copy mark, or null when the video has no light copy or the address is
 * not a posted video.
 */
export function lightCopyUrl(url: string | null | undefined): string | null {
  if (!url?.endsWith(LIGHT_COPY_MARK)) return null;
  const key = extractMediaStorageKey(url.slice(0, -LIGHT_COPY_MARK.length));
  return key && VIDEO_KEY.test(key) ? normalizeVideoUrl(`${key}${LIGHT_SUFFIX}`) : null;
}

export function isLightCopyUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const key = extractMediaStorageKey(url.split("#")[0]!);
  return !!key && key.endsWith(LIGHT_SUFFIX) && VIDEO_KEY.test(key.slice(0, -LIGHT_SUFFIX.length));
}

/** What the browser says about the connection (navigator.connection), where it says anything. */
export type ConnectionHint = {
  saveData?: boolean;
  effectiveType?: string;
  type?: string;
  downlink?: number;
};

/** Downlink threshold (Mbps) at or above which fast 4G/5G defaults to crisp HD. */
const FAST_DOWNLINK_MBPS = 5;

/**
 * Whether a video starts as the light copy:
 * - Always light when Save-Data is enabled or on slow cellular (slow-2g / 2g / 3g).
 * - Always HD on Wi-Fi, Ethernet, and desktops.
 * - On explicit cellular or phone-sized screens reporting a downlink, use HD when
 *   fast 4G/5G (`downlink >= 5 Mbps`) and light otherwise.
 * - Browsers that omit NetworkInformation (such as iOS Safari) default to HD,
 *   keeping the manual HD/light toggle available for users who want lower data use.
 */
export function prefersLightCopy(
  connection: ConnectionHint | null | undefined,
  phoneSizedScreen: boolean
): boolean {
  if (connection?.saveData) return true;
  if (connection?.type === "wifi" || connection?.type === "ethernet") return false;
  if (connection?.effectiveType && ["slow-2g", "2g", "3g"].includes(connection.effectiveType))
    return true;
  if (connection?.type === "cellular") {
    return !(
      connection.effectiveType === "4g" &&
      typeof connection.downlink === "number" &&
      connection.downlink >= FAST_DOWNLINK_MBPS
    );
  }
  if (
    phoneSizedScreen &&
    typeof connection?.downlink === "number" &&
    connection.downlink > 0 &&
    connection.downlink < FAST_DOWNLINK_MBPS
  ) {
    return true;
  }
  return false;
}

/** A video the server still converts, or could not convert (src/lib/foundation/held-videos.ts). */
export type HeldVideoState = "processing" | "failed";

/** What a post's owner and reviewing staff see for such a video. */
export const HELD_VIDEO_MESSAGES: Record<HeldVideoState, string> = {
  processing: "Video processing — check back in a few minutes.",
  failed: "We couldn't process this video. Please upload a different one.",
};
