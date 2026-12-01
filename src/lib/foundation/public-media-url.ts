/** A stored file's key, or a video's converted file ('<key>.hd.mp4', src/lib/media/video-copies.ts). */
export function foundationMediaUrl(key: string | null | undefined) {
  if (!key || !/^media\/[a-f0-9-]{36}(?:\.hd\.mp4)?$/.test(key)) return null;
  return `${(process.env.NEXT_PUBLIC_MEDIA_URL || "https://media.verifymzansi.com").replace(/\/$/, "")}/${key}`;
}
