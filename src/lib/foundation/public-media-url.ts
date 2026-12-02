import { LIGHT_COPY_MARK } from "../media/video-copies";

/** A stored file's key, or a video's converted file ('<key>.hd.mp4', src/lib/media/video-copies.ts). */
export function foundationMediaUrl(key: string | null | undefined) {
  if (!key || !/^media\/[a-f0-9-]{36}(?:\.hd\.mp4)?$/.test(key)) return null;
  return `${(process.env.NEXT_PUBLIC_MEDIA_URL || "https://media.verifymzansi.com").replace(/\/$/, "")}/${key}`;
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
