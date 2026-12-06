/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import {
  CAPTION_CAUTION_WORDS,
  SOCIAL_PLATFORMS,
  buildSocialCaption,
  captionCautionNote,
  cautionWords,
  postedLine,
  socialDownloadName,
  socialPostLink,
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
  // 06:30 on 6 December in South Africa.
  const priceOn = "2026-12-06T04:30:00Z";

  it("joins title, area, town and the dated price, then the link", () => {
    expect(
      buildSocialCaption(
        {
          title: "Ridges Village - cabin stay",
          area: "tourism_events",
          city: "Richards Bay",
          price: "From R850 per night",
          priceOn,
        },
        link
      )
    ).toEqual({
      caption: `Ridges Village - cabin stay · Tourism & Events · Richards Bay · From R850 per night (price as at 6 Dec 2026). Listed on VerifyMzansi: ${link}`,
      cautions: [],
    });
  });

  it("dates the price in South African time", () => {
    const { caption } = buildSocialCaption(
      {
        title: "Bicycle",
        area: "market",
        city: null,
        price: "R850",
        priceOn: "2026-12-31T22:30:00Z",
      },
      link
    );
    expect(caption).toContain("R850 (price as at 1 Jan 2027)");
  });

  it("leaves out a missing town or price (price on request)", () => {
    expect(
      buildSocialCaption(
        { title: "Nomsa Fashion", area: "business", city: null, price: null, priceOn },
        link
      ).caption
    ).toBe(`Nomsa Fashion · Mzansi Business. Listed on VerifyMzansi: ${link}`);
    expect(
      buildSocialCaption(
        { title: "Bicycle", area: "market", city: "Durban", price: "Free", priceOn },
        link
      ).caption
    ).toBe(
      `Bicycle · Mzansi Market · Durban · Free (price as at 6 Dec 2026). Listed on VerifyMzansi: ${link}`
    );
  });

  it("never edits the poster's words, but notes a word we never use about a post", () => {
    const result = buildSocialCaption(
      { title: "Gun safe for sale", area: "market", city: "Safe Town", price: "R1,500", priceOn },
      link
    );
    expect(result.caption).toBe(
      `Gun safe for sale · Mzansi Market · Safe Town · R1,500 (price as at 6 Dec 2026). Listed on VerifyMzansi: ${link}`
    );
    expect(result.cautions).toEqual([
      { field: "title", word: "safe" },
      { field: "town", word: "safe" },
    ]);
    expect(captionCautionNote(result.cautions[0])).toBe(
      "This title uses 'safe'. We never call a business or post safe ourselves: check the caption reads as the poster's words, or write your own."
    );
  });

  it("notes every caution word and its variants, in any case", () => {
    expect(
      cautionWords("VERIFIED Trusted plumber - Guaranteed, SAFEST and trustworthy; a guarantee")
    ).toEqual(["verified", "trusted", "guaranteed", "safest", "trustworthy", "guarantee"]);
    for (const word of CAPTION_CAUTION_WORDS)
      expect(cautionWords(`A ${word} post`)).toEqual([word]);
    expect(cautionWords("Safety boots and a fire-resistant cabinet")).toEqual([]);
    expect(cautionWords(null)).toEqual([]);
  });

  it("only our own wording is fixed: it never calls a post verified, trusted, guaranteed or safe", () => {
    const { caption } = buildSocialCaption(
      { title: "Jazz", area: "tourism_events", city: "Durban", price: "R150", priceOn },
      link
    );
    expect(caption.replace(link, "")).not.toMatch(/\b(verified|trusted|guaranteed|safe)\b/i);
  });

  it("drops trailing separator-like punctuation but keeps the poster's full stops", () => {
    expect(
      buildSocialCaption(
        { title: "Fire cabinet.", area: "market", city: "Durban, ", price: null, priceOn },
        link
      ).caption
    ).toBe(`Fire cabinet. · Mzansi Market · Durban. Listed on VerifyMzansi: ${link}`);
    expect(
      buildSocialCaption(
        { title: "Movers", area: "business", city: "Smith & Co.", price: null, priceOn },
        link
      ).caption
    ).toBe(`Movers · Mzansi Business · Smith & Co. Listed on VerifyMzansi: ${link}`);
    expect(
      buildSocialCaption(
        { title: "Is it here?", area: "market", city: null, price: null, priceOn },
        link
      ).caption
    ).toBe(`Is it here? · Mzansi Market. Listed on VerifyMzansi: ${link}`);
  });
});

describe("postedLine", () => {
  it("names the account, the day with its year and who marked it", () => {
    const postedAt = "2026-12-06T08:00:00+00:00";
    expect(postedLine("facebook", { postedAt, by: "Thabo M.", byMe: false })).toBe(
      "Posted on Facebook, Sun 6 Dec 2026, by Thabo M."
    );
    expect(postedLine("youtube", { postedAt, by: "Thabo M.", byMe: true })).toBe(
      "Posted on YouTube, Sun 6 Dec 2026, by you"
    );
    expect(postedLine("tiktok", { postedAt, by: null, byMe: false })).toBe(
      "Posted on TikTok, Sun 6 Dec 2026"
    );
  });
});

describe("socialDownloadName", () => {
  it("names a file after the post, its kind and position", () => {
    expect(socialDownloadName("Ridges Village - cabin stay!", "photo", 2)).toBe(
      "ridges-village-cabin-stay-photo-2"
    );
    expect(socialDownloadName("***", "video", 1)).toBe("verifymzansi-post-video-1");
    expect(socialDownloadName("Ünïcode Çafé", "photo", 1)).toBe("unicode-cafe-photo-1");
  });
});
