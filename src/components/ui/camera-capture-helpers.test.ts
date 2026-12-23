import { describe, expect, it } from "vitest";
import {
  analyseFrame,
  documentRect,
  documentSample,
  cameraProblem,
  isInAppBrowser,
  isPhoneOrTablet,
  jpegWithoutMetadata,
  qualityHint,
  scaledSize,
  shouldRetryWithPlainerSettings,
} from "./camera-capture-helpers";
import { cameraJpeg } from "@/test/fixtures/camera-jpeg";
import { cameraPhotoProblem } from "@/lib/foundation/camera-photo";

/** An RGBA frame of `width` x `height` filled by `pixel(x, y)` (grey levels). */
function frame(width: number, height: number, pixel: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const v = pixel(x, y);
      data.set([v, v, v, 255], (y * width + x) * 4);
    }
  return data;
}

describe("camera error mapping", () => {
  it.each([
    ["NotAllowedError", "blocked"],
    ["SecurityError", "blocked"],
    ["NotFoundError", "none"],
    ["MediaDevicesUnavailable", "none"],
    ["OverconstrainedError", "none"],
    ["NotReadableError", "busy"],
    ["TimeoutError", "busy"],
    ["AbortError", "failed"],
    ["", "failed"],
  ])("%s is shown as %s", (name, kind) => {
    expect(cameraProblem(name)).toBe(kind);
  });

  it("retries unsupported settings and missing cameras with plainer settings only", () => {
    expect(shouldRetryWithPlainerSettings("OverconstrainedError")).toBe(true);
    expect(shouldRetryWithPlainerSettings("NotFoundError")).toBe(true);
    expect(shouldRetryWithPlainerSettings("NotAllowedError")).toBe(false);
    expect(shouldRetryWithPlainerSettings("NotReadableError")).toBe(false);
  });
});

describe("browser checks", () => {
  it("recognises in-app browsers that often block cameras", () => {
    expect(isInAppBrowser("Mozilla/5.0 (iPhone) Mobile/15E148 Instagram 300.0")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (Linux; Android 14; wv) [FBAN/FB4A;FBAV/450.0]")).toBe(true);
    expect(
      isInAppBrowser(
        "Mozilla/5.0 (Linux; Android 14; K; wv) AppleWebKit Version/4.0 Chrome WhatsApp"
      )
    ).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile Safari/537.36")).toBe(
      false
    );
    expect(
      isInAppBrowser("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130 Safari/537.36")
    ).toBe(false);
  });

  it("tells phones from computers", () => {
    expect(isPhoneOrTablet("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Mobile/15E148")).toBe(true);
    expect(isPhoneOrTablet("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130")).toBe(false);
  });
});

describe("live quality hints", () => {
  it("asks for light, then less glare, then stillness, and is quiet for a good frame", () => {
    const dark = frame(40, 30, (x) => (x % 2 ? 20 : 40));
    expect(qualityHint(analyseFrame(dark, 40, 30))).toBe("Too dark: move to better light");
    const glare = frame(40, 30, (x, y) => (x < 10 && y < 10 ? 255 : x % 2 ? 90 : 150));
    expect(qualityHint(analyseFrame(glare, 40, 30))).toBe("Too much glare: tilt the card a little");
    const flat = frame(40, 30, () => 140);
    expect(qualityHint(analyseFrame(flat, 40, 30))).toBe("Hold still");
    const good = frame(40, 30, (x) => (x % 2 ? 90 : 170));
    expect(qualityHint(analyseFrame(good, 40, 30))).toBeNull();
  });

  it("measures an empty frame as nothing", () => {
    expect(analyseFrame([], 0, 0)).toEqual({ brightness: 0, glare: 0, sharpness: 0 });
  });
});

describe("photo size", () => {
  it("caps the long edge and never enlarges", () => {
    expect(scaledSize(3840, 2160, 2000)).toEqual({ width: 2000, height: 1125 });
    expect(scaledSize(1080, 1920, 1280)).toEqual({ width: 720, height: 1280 });
    expect(scaledSize(640, 480, 2000)).toEqual({ width: 640, height: 480 });
  });
});

it.each(["card", "book"] as const)(
  "requires aligned, stable edges to auto-capture a %s",
  (format) => {
    const w = 200,
      h = 150;
    const rect = documentRect(w, h, format);
    const sample = (offset: number) =>
      frame(w, h, (x, y) =>
        x > rect.left + offset && x < w - rect.left + offset && y > rect.top && y < h - rect.top
          ? 160 + ((x + y) % 2) * 40
          : 40
      );
    const aligned = sample(0);
    expect(documentSample(aligned, w, h, format).ready).toBe(false);
    expect(documentSample(aligned, w, h, format, sample(28)).ready).toBe(false);
    expect(documentSample(sample(28), w, h, format, sample(28)).ready).toBe(false);
    expect(documentSample(aligned, w, h, format, aligned).ready).toBe(true);
    expect(
      documentSample(
        frame(w, h, () => 255),
        w,
        h,
        format,
        aligned
      ).ready
    ).toBe(false);
  }
);

describe("photos an iPhone browser saves with metadata", () => {
  const read = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

  it("removes only the metadata, so the server accepts the photo", async () => {
    const saved = cameraJpeg({ exif: true });
    expect(cameraPhotoProblem(saved, "id_front")).toBe("has_exif");
    const sent = await jpegWithoutMetadata(new Blob([saved], { type: "image/jpeg" }));
    expect(sent.type).toBe("image/jpeg");
    expect(await read(sent)).toEqual(cameraJpeg());
    expect(cameraPhotoProblem(await read(sent), "id_front")).toBeNull();
  });

  it("leaves a clean, cut-off or other file as it is", async () => {
    for (const bytes of [
      cameraJpeg(),
      cameraJpeg({ exif: true }).slice(0, 25),
      new Uint8Array(3),
    ]) {
      const blob = new Blob([bytes], { type: "image/jpeg" });
      expect(await jpegWithoutMetadata(blob)).toBe(blob);
    }
  });
});
