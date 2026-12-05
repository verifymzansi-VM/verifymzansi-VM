import { describe, expect, it } from "vitest";
import { trafficSourceFor } from "./commercial-events";

const OWN_HOST = "verifymzansi.com";

describe("post view traffic source", () => {
  it("counts visits from YouTube as social", () => {
    expect(trafficSourceFor("https://www.youtube.com/", OWN_HOST)).toBe("social");
    expect(trafficSourceFor("https://m.youtube.com/watch?v=abc", OWN_HOST)).toBe("social");
    expect(trafficSourceFor("https://youtu.be/abc", OWN_HOST)).toBe("social");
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
