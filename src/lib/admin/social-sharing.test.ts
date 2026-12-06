/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import {
  CAPTION_FORBIDDEN_WORDS,
  SOCIAL_PLATFORMS,
  buildSocialCaption,
  socialDownloadName,
  socialPostLink,
  withoutForbiddenWords,
} from "./social-sharing";

const ID = "11111111-1111-4111-8111-111111111111";
const SITE = "https://verifymzansi.com";

describe("socialPostLink", () => {
  it.each(SOCIAL_PLATFORMS.map((platform) => platform.id))(
    "gives the absolute public address with the %s campaign tags",
    (platform) => {
      expect(socialPostLink(`/tourism-events/${ID}`, platform, SITE)).toBe(
        `${SITE}/tourism-events/${ID}?utm_source=${platform}&utm_medium=social&utm_campaign=customer-post`
      );
    }
  );

  it("uses the site address without a doubled slash", () => {
    expect(socialPostLink(`/listing/${ID}`, "tiktok", "https://staging.example.com/")).toBe(
      `https://staging.example.com/listing/${ID}?utm_source=tiktok&utm_medium=social&utm_campaign=customer-post`
    );
  });
});

describe("buildSocialCaption", () => {
  const link = socialPostLink(`/tourism-events/${ID}`, "facebook", SITE);

  it("joins title, area, city and price, then the link", () => {
    expect(
      buildSocialCaption(
        {
          title: "Ridges Village - cabin stay",
          area: "tourism_events",
          city: "Richards Bay",
          price: "From R850 per night",
        },
        link
      )
    ).toEqual({
      caption: `Ridges Village - cabin stay · Tourism & Events · Richards Bay · From R850 per night. Listed on VerifyMzansi: ${link}`,
      removed: [],
    });
  });

  it("leaves out a missing city or price (price on request)", () => {
    expect(
      buildSocialCaption(
        { title: "Nomsa Fashion", area: "business", city: null, price: null },
        link
      ).caption
    ).toBe(`Nomsa Fashion · Mzansi Business. Listed on VerifyMzansi: ${link}`);
    expect(
      buildSocialCaption({ title: "Bicycle", area: "market", city: "Durban", price: "Free" }, link)
        .caption
    ).toBe(`Bicycle · Mzansi Market · Durban · Free. Listed on VerifyMzansi: ${link}`);
  });

  it("never calls a post verified, trusted, guaranteed or safe, and says what it left out", () => {
    const result = buildSocialCaption(
      {
        title: "VERIFIED Trusted plumber - Guaranteed and SAFE work",
        area: "business",
        city: "Safe Town",
        price: "R150",
      },
      link
    );
    for (const word of CAPTION_FORBIDDEN_WORDS)
      expect(result.caption.toLowerCase()).not.toMatch(new RegExp(`\\b${word}\\b`));
    expect(result.caption).toBe(
      `plumber - and work · Mzansi Business · Town · R150. Listed on VerifyMzansi: ${link}`
    );
    expect(result.removed.sort()).toEqual(["guaranteed", "safe", "trusted", "verified"]);
  });

  it("keeps the VerifyMzansi name and words that only contain a forbidden word", () => {
    const result = buildSocialCaption(
      { title: "Safety boots", area: "market", city: "Pretoria", price: "R450" },
      link
    );
    expect(result.removed).toEqual([]);
    expect(result.caption).toContain("Safety boots");
    expect(result.caption).toContain("Listed on VerifyMzansi:");
  });

  it("never uses a forbidden word in any caption it builds", () => {
    const titles = ["Verified", "trusted!", "100% guaranteed", "safe-house", "Is it safe?"];
    for (const title of titles)
      for (const area of ["market", "business", "tourism_events"] as const) {
        const { caption } = buildSocialCaption({ title, area, city: "safe", price: null }, link);
        expect(caption).not.toMatch(/\b(verified|trusted|guaranteed|safe)\b/i);
      }
  });
});

describe("withoutForbiddenWords", () => {
  it("returns the text unchanged when it has none", () => {
    expect(withoutForbiddenWords("  Jazz on the lawn ")).toEqual({
      text: "Jazz on the lawn",
      removed: [],
    });
  });
});

describe("socialDownloadName", () => {
  it("names a file after the post, its kind and position", () => {
    expect(socialDownloadName("Ridges Village - cabin stay!", "photo", 2)).toBe(
      "ridges-village-cabin-stay-photo-2"
    );
    expect(socialDownloadName("***", "video", 1)).toBe("verifymzansi-post-video-1");
  });
});
