import { describe, expect, it } from "vitest";
import { captionBottom, captionTop, mediaTop, TOP_BUTTONS_PX } from "./letterbox";

// A 375 x 812 phone: the action bar is 44 px tall, 28 px above the bottom edge (plus the safe area).
const BAR_TOP = 812 - 28 - 44;
const BAR_TOP_IPHONE = BAR_TOP - 34;

describe("mediaTop", () => {
  it("pins tall, portrait and square pictures to the very top", () => {
    expect(mediaTop(390, 844, 1080, 1920)).toBe(0);
    expect(mediaTop(390, 844, 1080, 1350)).toBe(0);
    expect(mediaTop(390, 844, 1080, 1080)).toBe(0);
  });

  it("starts a wide picture just below the top buttons", () => {
    expect(mediaTop(390, 844, 1920, 1080)).toBe(TOP_BUTTONS_PX);
  });

  it("keeps a wide picture at the top when it fills the height (a desktop window)", () => {
    expect(mediaTop(1600, 800, 1920, 1080)).toBe(0);
  });

  it("is 0 until the sizes are known", () => {
    expect(mediaTop(390, 844, 0, 0)).toBe(0);
  });
});

describe("captionTop", () => {
  it("puts the title under a wide video, which starts below the top buttons", () => {
    // 16:9 at 375 px wide is 210.9 px tall, from 64 px down.
    expect(captionTop(375, 812, 1920, 1080, BAR_TOP)).toBe(Math.round(64 + 210.9375 + 12));
    expect(captionTop(375, 812, 1920, 1080, BAR_TOP_IPHONE)).not.toBeNull();
  });

  it("puts the title under a tall 9:16 video pinned to the top when the screen is taller", () => {
    // 390 x 844: the video is 693 px tall; title and price need 88 px, the bar starts at 772.
    expect(captionTop(390, 844, 1080, 1920, 844 - 28 - 44)).toBeNull();
    // A taller phone (390 x 900) has room under it.
    expect(captionTop(390, 900, 1080, 1920, 900 - 28 - 44)).toBe(Math.round(693.33 + 12));
  });

  it("keeps the title over a video that fills the screen", () => {
    expect(captionTop(375, 812, 1080, 2340, BAR_TOP)).toBeNull();
  });

  it("4:5 sits at the top, so the title fits under it, clear of the bar", () => {
    // The picture is 468.75 px tall from the top.
    const top = captionTop(375, 812, 1080, 1350, BAR_TOP);
    expect(top).toBe(Math.round(468.75 + 12));
    expect(top! - 12 + 88 + 8).toBeLessThanOrEqual(BAR_TOP);
    expect(captionTop(375, 812, 1080, 1350, BAR_TOP_IPHONE)).not.toBeNull();
  });

  it("waits until the video's size is known", () => {
    expect(captionTop(375, 812, 0, 0, BAR_TOP)).toBeNull();
    expect(captionTop(0, 0, 1920, 1080, BAR_TOP)).toBeNull();
  });
});

describe("captionBottom", () => {
  it("sits the title just above the action bar", () => {
    expect(captionBottom(812, BAR_TOP)).toBe(28 + 44 + 12);
  });
});
