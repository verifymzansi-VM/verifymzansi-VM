/**
 * Pure helpers for the verification camera: how a camera error is shown, the
 * in-app browser check, the live quality hints and the photo size. Kept apart
 * from the component so they can be tested without a camera.
 */

/** What the member is shown when the camera cannot start. */
export type CameraProblem = "blocked" | "none" | "busy" | "failed";

/**
 * - blocked: the browser or the member refused the camera (per-browser steps);
 * - none: no camera, or no camera API here (continue on a phone);
 * - busy: another app holds the camera, or it took too long to start;
 * - failed: anything else.
 * OverconstrainedError never reaches this: the component first retries with
 * plainer settings, silently.
 */
export function cameraProblem(errorName: string): CameraProblem {
  switch (errorName) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "blocked";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "MediaDevicesUnavailable":
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return "none";
    case "NotReadableError":
    case "TrackStartError":
    case "TimeoutError":
      return "busy";
    default:
      return "failed";
  }
}

/** Errors worth one more try with plainer camera settings. */
export function shouldRetryWithPlainerSettings(errorName: string): boolean {
  return [
    "OverconstrainedError",
    "ConstraintNotSatisfiedError",
    "NotFoundError",
    "DevicesNotFoundError",
  ].includes(errorName);
}

/** WhatsApp, Facebook, Instagram and similar in-app browsers often block cameras. */
export function isInAppBrowser(userAgent: string): boolean {
  return /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Line\/|Snapchat|TikTok|musical_ly|; wv\)/i.test(
    userAgent
  );
}

export function isPhoneOrTablet(userAgent: string): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent);
}

export type FrameQuality = {
  /** Average brightness, 0 to 255. */
  brightness: number;
  /** Share of nearly white pixels, 0 to 1. */
  glare: number;
  /** Average difference between neighbouring pixels: higher is sharper. */
  sharpness: number;
};

/** Brightness, glare and sharpness of an RGBA frame (a small sample is enough). */
export function analyseFrame(rgba: ArrayLike<number>, width: number, height: number): FrameQuality {
  const count = width * height;
  if (!count) return { brightness: 0, glare: 0, sharpness: 0 };
  const luma = new Float32Array(count);
  let sum = 0;
  let blown = 0;
  for (let i = 0; i < count; i += 1) {
    const value = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    luma[i] = value;
    sum += value;
    if (value >= 250) blown += 1;
  }
  let edges = 0;
  let pairs = 0;
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x + 1 < width; x += 1) {
      edges += Math.abs(luma[y * width + x + 1] - luma[y * width + x]);
      pairs += 1;
    }
  for (let y = 0; y + 1 < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      edges += Math.abs(luma[(y + 1) * width + x] - luma[y * width + x]);
      pairs += 1;
    }
  return { brightness: sum / count, glare: blown / count, sharpness: pairs ? edges / pairs : 0 };
}

export const QUALITY_LIMITS = { dark: 60, glare: 0.04, blurry: 4 } as const;

/** One short live hint, or null when the frame looks fine. Hints never block a photo. */
export function qualityHint(quality: FrameQuality): string | null {
  if (quality.brightness < QUALITY_LIMITS.dark) return "Too dark: move to better light";
  if (quality.glare > QUALITY_LIMITS.glare) return "Too much glare: tilt the card a little";
  if (quality.sharpness < QUALITY_LIMITS.blurry) return "Hold still";
  return null;
}

/** The size a photo is saved at: the long edge at most `maxEdge`, never enlarged. */
export function scaledSize(width: number, height: number, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Long edge of the saved ID photo and selfie, and the JPEG quality. */
export const PHOTO_LIMITS = { idLongEdge: 2000, selfieLongEdge: 1280, jpegQuality: 0.85 } as const;

/** Same centred guide in camera pixels for the preview and the small, local sample. */
export function documentRect(width: number, height: number, format: "card" | "book") {
  const ratio = format === "card" ? 856 / 540 : 540 / 750;
  const w = Math.min(width, height * ratio) * 0.86;
  const h = w / ratio;
  return { left: (width - w) / 2, top: (height - h) / 2, width: w, height: h };
}

/**
 * A framing aid, never evidence that the document is genuine. Look for a
 * consistent transition near each edge, then compare consecutive samples.
 * A busy background, motion or poor light leaves the manual shutter available.
 */
export function documentSample(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  format: "card" | "book",
  previous?: Uint8ClampedArray
) {
  const hint = qualityHint(analyseFrame(pixels, width, height));
  if (hint) return { hint, ready: false };
  const box = documentRect(width, height, format);
  function light(x: number, y: number) {
    const offset =
      (Math.round(box.top + y * box.height) * width + Math.round(box.left + x * box.width)) * 4;
    return (pixels[offset] + 2 * pixels[offset + 1] + pixels[offset + 2]) / 4;
  }
  for (const side of [0, 1]) {
    const inset = side ? -0.06 : 0.06;
    let horizontal = 0,
      vertical = 0;
    for (let i = 1; i <= 9; i++) {
      const t = i / 10;
      if (Math.abs(light(t, side + inset) - light(t, side - inset)) > 30) horizontal++;
      if (Math.abs(light(side + inset, t) - light(side - inset, t)) > 30) vertical++;
    }
    if (horizontal < 7 || vertical < 7) return { hint: "Line up all four edges", ready: false };
  }
  let change = 0;
  if (previous?.length === pixels.length) {
    for (let i = 0; i < pixels.length; i += 4) {
      change += Math.abs(previous[i + 1] - pixels[i + 1]);
    }
  }
  return {
    hint: "Hold steady",
    ready: previous?.length === pixels.length && change / (width * height) < 5,
  };
}

/**
 * The page's own JPEG without the metadata blocks (EXIF, XMP) some browsers,
 * such as Safari on an iPhone, may add when saving a canvas. The server refuses
 * photos that carry them, because gallery photos do. The picture is unchanged.
 */
export async function jpegWithoutMetadata(blob: Blob): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return blob;
  const kept: Uint8Array<ArrayBuffer>[] = [bytes.subarray(0, 2)];
  let removed = false;
  let at = 2;
  // Every block up to the start of the image data.
  while (at + 4 <= bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda) {
    const end = at + 2 + ((bytes[at + 2] << 8) | bytes[at + 3]);
    if (end < at + 4 || end > bytes.length) return blob;
    if (bytes[at + 1] === 0xe1) removed = true;
    else kept.push(bytes.subarray(at, end));
    at = end;
  }
  return removed ? new Blob([...kept, bytes.subarray(at)], { type: blob.type }) : blob;
}
