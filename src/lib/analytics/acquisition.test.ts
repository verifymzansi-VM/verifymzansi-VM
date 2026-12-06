import { describe, expect, it } from "vitest";
import {
  buildAcquisitionTouch,
  isYouTubeHost,
  nextAcquisitionTouch,
  parseAcquisitionCookie,
} from "./acquisition";

const now = new Date("2026-09-25T10:00:00Z");

describe("acquisition touch", () => {
  it("captures a partner referral code in upper case", () => {
    const touch = buildAcquisitionTouch("?ref=thando1", "/", "", now);
    expect(touch).toMatchObject({ partnerCode: "THANDO1", landingPath: "/" });
  });

  it("captures UTM campaigns and classifies paid traffic", () => {
    const touch = buildAcquisitionTouch(
      "?utm_source=facebook&utm_medium=cpc&utm_campaign=launch",
      "/pricing",
      "https://l.facebook.com/",
      now
    );
    expect(touch).toMatchObject({ source: "PAID_CAMPAIGN", campaignId: "launch" });
    expect(touch?.utm).toEqual({
      utm_source: "facebook",
      utm_medium: "cpc",
      utm_campaign: "launch",
    });
  });

  it("counts visits from YouTube as social", () => {
    for (const referrer of [
      "https://www.youtube.com/",
      "https://m.youtube.com/watch?v=abc",
      "https://youtu.be/abc",
      "android-app://com.google.android.youtube/",
      "android-app://com.google.android.apps.youtube.music/",
      "android-app://com.google.android.apps.youtube.kids/",
    ]) {
      expect(buildAcquisitionTouch("", "/", referrer, now)).toMatchObject({ source: "SOCIAL" });
    }
  });

  it("does not count look-alike YouTube hosts as social", () => {
    for (const referrer of ["https://youtube.evil.org/", "https://notyoutube.example/"]) {
      expect(buildAcquisitionTouch("", "/", referrer, now)).toBeNull();
    }
    expect(isYouTubeHost("www.youtube.com")).toBe(true);
    expect(isYouTubeHost("youtube.com.evil.org")).toBe(false);
    expect(isYouTubeHost("myyoutu.be")).toBe(false);
  });

  it("ignores direct visits and malformed codes", () => {
    expect(buildAcquisitionTouch("", "/", "", now)).toBeNull();
    expect(buildAcquisitionTouch("?ref=<script>", "/", "", now)).toBeNull();
  });

  it("round-trips through the cookie value", () => {
    const touch = buildAcquisitionTouch("?org=city-of-xyz", "/", "", now);
    expect(parseAcquisitionCookie(encodeURIComponent(JSON.stringify(touch)))).toEqual(touch);
    expect(parseAcquisitionCookie("not json")).toBeNull();
  });

  it("keeps the first touch but adds a later partner link's code to one without", () => {
    const organic = buildAcquisitionTouch("?org=city-of-xyz", "/", "https://www.google.com/", now);
    const partner = buildAcquisitionTouch("?ref=thando1", "/", "", now);
    expect(nextAcquisitionTouch(null, partner)).toEqual(partner);
    expect(nextAcquisitionTouch(organic, partner)).toEqual({
      ...organic,
      partnerCode: "THANDO1",
    });
    expect(
      nextAcquisitionTouch(partner, buildAcquisitionTouch("?ref=other22", "/", "", now))
    ).toBeNull();
    expect(
      nextAcquisitionTouch(organic, buildAcquisitionTouch("?utm_source=x", "/", "", now))
    ).toBeNull();
    expect(nextAcquisitionTouch(organic, null)).toBeNull();
  });
});
