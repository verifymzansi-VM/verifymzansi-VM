import { describe, expect, it } from "vitest";
import { trafficSourceFor } from "./commercial-events";

const OWN_HOST = "verifymzansi.com";

describe("post view traffic source", () => {
  it("counts visits from YouTube as social", () => {
    expect(trafficSourceFor("https://www.youtube.com/", OWN_HOST)).toBe("social");
    expect(trafficSourceFor("https://m.youtube.com/watch?v=abc", OWN_HOST)).toBe("social");
    expect(trafficSourceFor("https://youtu.be/abc", OWN_HOST)).toBe("social");
    // The Android app's referrer host contains "google" but is not a search engine.
    expect(trafficSourceFor("android-app://com.google.android.youtube/", OWN_HOST)).toBe("social");
  });

  it("does not count look-alike YouTube hosts as social", () => {
    expect(trafficSourceFor("https://youtube.evil.org/", OWN_HOST)).toBe("referral");
    expect(trafficSourceFor("https://notyoutube.example/", OWN_HOST)).toBe("referral");
  });

  it("keeps the other sources as they were", () => {
    expect(trafficSourceFor("https://l.facebook.com/", OWN_HOST)).toBe("social");
    expect(trafficSourceFor("https://www.google.com/", OWN_HOST)).toBe("search");
    expect(trafficSourceFor("https://verifymzansi.com/search", OWN_HOST)).toBe("internal");
    expect(trafficSourceFor("https://example.org/", OWN_HOST)).toBe("referral");
    expect(trafficSourceFor("", OWN_HOST)).toBeUndefined();
    expect(trafficSourceFor("not a url", OWN_HOST)).toBeUndefined();
  });
});
