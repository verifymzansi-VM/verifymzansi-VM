import { extractMediaStorageKey } from "../utils/media-url";

/**
 * A posted video's copies (video plan, phase 3), stored beside it so media
 * clean-up deletes them with it and its edge purge by prefix covers them:
 * - the light copy: 540p H.264/AAC, for phones on mobile data;
 * - the converted file: an upload that broke the keep rule, converted to
 *   H.264/AAC. Since update 20261201160000_video_copy_retries.sql it replaces
 *   the original at the video's own key (the original was kept private until
 *   then); '.hd.mp4' is only the separate file of an earlier conversion,
 *   which posts play instead of the original while it is recorded.
 * The video copies Worker (workers/video-copies.ts) makes both after upload;
 * the database records them (update 20261201090000_video_light_copies.sql).
 */
const LIGHT_SUFFIX = ".light.mp4";
const CONVERTED_SUFFIX = ".hd.mp4";
const VIDEO_KEY = /^media\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
/** A video's own key, or its converted file's key. */
const PLAYED_KEY = /^(media\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(\.hd\.mp4)?$/;

export type VideoCopy = "light" | "hd";

export function videoCopyKey(objectKey: string, copy: VideoCopy): string {
  if (!VIDEO_KEY.test(objectKey)) throw new Error("Not a video key");
  return objectKey + (copy === "light" ? LIGHT_SUFFIX : CONVERTED_SUFFIX);
}

/** The copy keys deleted with every media object (a missing one is harmless). */
export function videoCopyKeys(objectKey: string): string[] {
  return VIDEO_KEY.test(objectKey)
    ? [videoCopyKey(objectKey, "light"), videoCopyKey(objectKey, "hd")]
    : [];
}

function mediaBase(): string {
  return (process.env.NEXT_PUBLIC_MEDIA_URL || "https://media.verifymzansi.com").replace(
    /\/+$/,
    ""
  );
}

/**
 * The mark a posted video's address carries when the database says its light
 * copy exists (src/lib/foundation/public-media-url.ts foundationVideoUrl). It
 * is a fragment, so the browser never sends it and the edge caches the video
 * under its plain address.
 */
export const LIGHT_COPY_MARK = "#light";

/**
 * The light copy's address for a posted video's address (its own or its
 * converted file's) that carries the light copy mark, or null when the video
 * has no light copy or the address is not a posted video.
 */
export function lightCopyUrl(url: string | null | undefined): string | null {
  if (!url?.endsWith(LIGHT_COPY_MARK)) return null;
  const key = extractMediaStorageKey(url.slice(0, -LIGHT_COPY_MARK.length));
  const match = key ? PLAYED_KEY.exec(key) : null;
  return match ? `${mediaBase()}/${match[1]}${LIGHT_SUFFIX}` : null;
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
};

/**
 * Whether a video starts as the light copy: on mobile data, with data saver,
 * on a slow connection, or (when the browser does not say) on a phone-sized
 * screen. Wi-Fi, a cable and desktops start in HD.
 */
export function prefersLightCopy(
  connection: ConnectionHint | null | undefined,
  phoneSizedScreen: boolean
): boolean {
  if (connection?.saveData) return true;
  if (connection?.type === "cellular") return true;
  if (connection?.type === "wifi" || connection?.type === "ethernet") return false;
  if (connection?.effectiveType && ["slow-2g", "2g", "3g"].includes(connection.effectiveType))
    return true;
  return phoneSizedScreen;
}

/** A video the server still converts, or could not convert (src/lib/foundation/held-videos.ts). */
export type HeldVideoState = "processing" | "failed";

/** What a post's owner and reviewing staff see for such a video. */
export const HELD_VIDEO_MESSAGES: Record<HeldVideoState, string> = {
  processing: "Video processing — check back in a few minutes.",
  failed: "We couldn't process this video. Please upload a different one.",
};
