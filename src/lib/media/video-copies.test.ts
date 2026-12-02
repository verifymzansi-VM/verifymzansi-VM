import { describe, expect, it } from "vitest";
import {
  isLightCopyUrl,
  lightCopyUrl,
  prefersLightCopy,
  videoCopyKey,
  videoCopyKeys,
} from "./video-copies";

const key = "media/0f8fad5b-d9cb-469f-a165-70867728950e";
const host = "https://media.verifymzansi.com";

describe("video copy keys", () => {
  it("sit beside the video's own key, under its purge prefix", () => {
    expect(videoCopyKey(key, "light")).toBe(`${key}.light.mp4`);
    expect(videoCopyKey(key, "hd")).toBe(`${key}.hd.mp4`);
    expect(videoCopyKeys(key)).toEqual([`${key}.light.mp4`, `${key}.hd.mp4`]);
    for (const copy of videoCopyKeys(key)) expect(copy.startsWith(key)).toBe(true);
  });

  it("are never made for anything but a stored file's key", () => {
    expect(() => videoCopyKey("listings/a.mp4", "light")).toThrow();
    expect(videoCopyKeys(`${key}.w800.webp`)).toEqual([]);
  });
});

describe("lightCopyUrl", () => {
  it("finds the light copy of a marked video, its converted file or its proxied address", () => {
    expect(lightCopyUrl(`${host}/${key}#light`)).toBe(`${host}/${key}.light.mp4`);
    expect(lightCopyUrl(`${host}/${key}.hd.mp4#light`)).toBe(`${host}/${key}.light.mp4`);
    expect(lightCopyUrl(`/api/media/serve/${key}#light`)).toBe(`${host}/${key}.light.mp4`);
    expect(lightCopyUrl(`${key}#light`)).toBe(`${host}/${key}.light.mp4`);
  });

  it("is null for a video the database says has no light copy", () => {
    expect(lightCopyUrl(`${host}/${key}`)).toBeNull();
    expect(lightCopyUrl(`${host}/${key}.hd.mp4`)).toBeNull();
  });

  it("is null for anything that is not a posted video", () => {
    expect(lightCopyUrl(undefined)).toBeNull();
    expect(lightCopyUrl("blob:https://verifymzansi.com/123")).toBeNull();
    expect(lightCopyUrl(`${host}/listings/clip.mp4#light`)).toBeNull();
    expect(lightCopyUrl(`${host}/${key}.light.mp4#light`)).toBeNull();
    expect(
      lightCopyUrl("https://example.com/media/0f8fad5b-d9cb-469f-a165-70867728950e#light")
    ).toBeNull();
  });

  it("recognises a light copy's own address", () => {
    expect(isLightCopyUrl(`${host}/${key}.light.mp4`)).toBe(true);
    expect(isLightCopyUrl(`${host}/${key}`)).toBe(false);
    expect(isLightCopyUrl(`${host}/${key}.hd.mp4`)).toBe(false);
    expect(isLightCopyUrl("")).toBe(false);
  });
});

describe("prefersLightCopy", () => {
  it("chooses the light copy on mobile data, data saver and slow connections", () => {
    expect(prefersLightCopy({ type: "cellular" }, false)).toBe(true);
    expect(prefersLightCopy({ saveData: true, type: "wifi" }, false)).toBe(true);
    expect(prefersLightCopy({ effectiveType: "3g" }, false)).toBe(true);
    expect(prefersLightCopy({ effectiveType: "2g" }, false)).toBe(true);
  });

  it("chooses HD on Wi-Fi, a cable and desktops", () => {
    expect(prefersLightCopy({ type: "wifi" }, true)).toBe(false);
    expect(prefersLightCopy({ type: "ethernet", effectiveType: "4g" }, true)).toBe(false);
    expect(prefersLightCopy({ effectiveType: "4g" }, false)).toBe(false);
    expect(prefersLightCopy(undefined, false)).toBe(false);
  });

  it("chooses the light copy on a phone-sized screen when the browser does not say", () => {
    expect(prefersLightCopy(undefined, true)).toBe(true);
    expect(prefersLightCopy({ effectiveType: "4g" }, true)).toBe(true);
    expect(prefersLightCopy({ type: "unknown" }, true)).toBe(true);
  });
});
