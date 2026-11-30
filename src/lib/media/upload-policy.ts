/**
 * Cache lifetime of every stored photo and video (video plan: a removed file's
 * copies are gone within 7 days at the latest). Media cleanup deletes the file
 * from storage, then purges the edge cache by prefix; this bounds any copy the
 * purge cannot reach, such as a phone's own cache.
 */
export const MEDIA_CACHE_CONTROL = "public, max-age=604800, immutable";

/** The stored (converted) video: the server refuses anything larger. */
export const MAX_VIDEO_UPLOAD_BYTES = 50 * 1024 * 1024;
/** A phone original accepted only to be converted first (about 2 minutes of 1080p). */
export const MAX_VIDEO_ORIGINAL_BYTES = 300 * 1024 * 1024;

/** Include response time after sending a full 50 MiB clip over a 0.5 Mbps uplink. */
export function mediaUploadTimeoutMs(bytes: number): number {
  return Math.min(15 * 60_000, Math.max(120_000, Math.ceil((bytes / 62_500) * 1000) + 30_000));
}
