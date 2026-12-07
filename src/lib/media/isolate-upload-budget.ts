import { MAX_VIDEO_UPLOAD_BYTES } from "@/lib/media/upload-policy";

/**
 * Per-isolate in-flight large upload byte budget (75 MB inside Cloudflare
 * Workers' 128 MB isolate limit). Shared across raw video uploads, large
 * multipart uploads, and internal video-copy uploads so concurrent large
 * bodies shed cleanly with 503 + Retry-After instead of triggering an isolate
 * OOM.
 */
const MAX_ISOLATE_VIDEO_UPLOAD_BYTES = 75 * 1024 * 1024;

/** Multipart uploads above this declared size reserve against the isolate budget. */
export const MULTIPART_BUDGET_THRESHOLD_BYTES = 10 * 1024 * 1024;

let inFlightUploadBytes = 0;

export function parseDeclaredUploadBytes(
  header: string | null,
  maxBytes = MAX_VIDEO_UPLOAD_BYTES
): number {
  if (!header) return maxBytes;
  const parsed = Number(header.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return maxBytes;
  return Math.min(Math.ceil(parsed), maxBytes);
}

/**
 * Reserves `bytes` against this isolate's in-flight upload memory budget.
 * Returns a release callback on success, or `null` when reserving would exceed
 * the isolate budget while another large upload is already in flight.
 */
export function reserveIsolateUploadBytes(bytes: number): (() => void) | null {
  const reserved = Math.max(0, Math.ceil(bytes));
  if (reserved === 0) return () => {};
  if (inFlightUploadBytes > 0 && inFlightUploadBytes + reserved > MAX_ISOLATE_VIDEO_UPLOAD_BYTES) {
    return null;
  }
  inFlightUploadBytes += reserved;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    inFlightUploadBytes = Math.max(0, inFlightUploadBytes - reserved);
  };
}

/** Test helper to reset per-isolate upload memory tracking. */
export function resetIsolateVideoUploadBudgetForTests(): void {
  inFlightUploadBytes = 0;
}
