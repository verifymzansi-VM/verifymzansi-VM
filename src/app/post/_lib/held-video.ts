import { foundationMediaUrl } from "@/lib/foundation/public-media-url";
import type { HeldVideoState } from "@/lib/media/video-copies";

/**
 * A video the server still converts reaches the edit forms at its signed-in
 * address (heldVideoUrl in src/lib/foundation/held-videos.ts), so its owner
 * can play it there. Saving sends its stored address back instead, which is
 * the only form the post commands accept.
 */
const HELD_VIDEO = /^\/api\/media\/held\/[0-9a-f-]{36}\/([0-9a-f-]{36})$/;

export function isHeldVideoUrl(url: unknown): url is string {
  return typeof url === "string" && HELD_VIDEO.test(url);
}

/** The stored address of a held video; any other address unchanged. */
export function savedVideoUrl(url: string): string {
  const match = HELD_VIDEO.exec(url);
  return (match && foundationMediaUrl(`media/${match[1]}`)) || url;
}

/** The owner read's `video_status` ('processing' or 'failed'), if any. */
export function heldVideoStatus(value: unknown): HeldVideoState | null {
  return value === "processing" || value === "failed" ? value : null;
}
