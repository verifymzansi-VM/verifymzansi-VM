import { describe, expect, it } from "vitest";
import { captionBottom, captionTop, mediaTop } from "./letterbox";

// A 375 x 812 phone: the action bar is 44 px tall, 28 px above the bottom edge (plus the safe area).
const BAR_TOP = 812 - 28 - 44;
const BAR_TOP_IPHONE = BAR_TOP - 34;

describe("mediaTop", () => {
  it("pins a full-screen (tall 9:16) picture to the very top", () => {
    expect(mediaTop(390, 844, 1080, 1920)).toBe(0);
    expect(mediaTop(375, 812, 1080, 2340)).toBe(0);
  });

  it("keeps every other shape in the middle of the screen", () => {
    // 16:9 at 390 px wide is 219 px tall: (844 - 219) / 2 above it.
    expect(mediaTop(390, 844, 1920, 1080)).toBe(Math.round((844 - 219.375) / 2));
    expect(mediaTop(390, 844, 1080, 1080)).toBe(Math.round((844 - 390) / 2));
    expect(mediaTop(390, 844, 1080, 1350)).toBe(Math.round((844 - 487.5) / 2));
  });

  it("is 0 when the picture fills the height (a desktop window) or the sizes are unknown", () => {
    expect(mediaTop(1600, 800, 1920, 1080)).toBe(0);
    expect(mediaTop(390, 844, 0, 0)).toBe(0);
  });
});

describe("captionTop", () => {
  it("puts the title under a centred wide video", () => {
    const top = Math.round((812 - 210.9375) / 2);
    expect(captionTop(375, 812, 1920, 1080, BAR_TOP)).toBe(Math.round(top + 210.9375 + 12));
    expect(captionTop(375, 812, 1920, 1080, BAR_TOP_IPHONE)).not.toBeNull();
  });

  it("puts the title under a centred square picture", () => {
    const top = Math.round((812 - 375) / 2);
    expect(captionTop(375, 812, 1080, 1080, BAR_TOP)).toBe(Math.round(top + 375 + 12));
  });

  it("keeps the title over a full-screen video pinned to the top when the strip is thin", () => {
    // 390 x 844: the video is 693 px tall; title and price need 88 px, the bar starts at 772.
    expect(captionTop(390, 844, 1080, 1920, 844 - 28 - 44)).toBeNull();
    // A taller phone (390 x 900) has room under it.
    expect(captionTop(390, 900, 1080, 1920, 900 - 28 - 44)).toBe(Math.round(693.33 + 12));
    expect(captionTop(375, 812, 1080, 2340, BAR_TOP)).toBeNull();
  });

  it("puts the title under a centred 4:5 picture, clear of the bar", () => {
    // 468.75 px tall, centred on 812: bottom at 641; the title ends at 737, above the bar at 740.
    expect(captionTop(375, 812, 1080, 1350, BAR_TOP)).toBe(
      Math.round(Math.round((812 - 468.75) / 2) + 468.75 + 12)
    );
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
