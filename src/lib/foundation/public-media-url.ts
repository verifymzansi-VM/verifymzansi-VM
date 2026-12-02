import { LIGHT_COPY_MARK } from "../media/video-copies";
import { mediaBaseUrl } from "../utils/media-url";

/**
 * A stored file's key, or a video's '<key>.hd.mp4' file, which the public
 * reads still answer for a video converted before update
 * 20261201160000_video_copy_retries.sql (contract later: drop converted_key).
 */
export function foundationMediaUrl(key: string | null | undefined) {
  if (!key || !/^media\/[a-f0-9-]{36}(?:\.hd\.mp4)?$/.test(key)) return null;
  return `${mediaBaseUrl()}/${key}`;
}

/**
 * A posted video's address. When the database says its light copy exists, the
 * address carries the '#light' mark (a fragment: never sent, never cached
 * apart), so players ask for the light copy only when there is one.
 */
export function foundationVideoUrl(key: string | null | undefined, hasLight = false) {
  const url = foundationMediaUrl(key);
  return url && hasLight ? `${url}${LIGHT_COPY_MARK}` : url;
}
