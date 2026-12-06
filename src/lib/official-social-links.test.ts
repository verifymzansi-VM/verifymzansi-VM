import { describe, expect, it } from "vitest";
import {
  OFFICIAL_SOCIAL_LINK_DEFAULTS,
  getOfficialSocialLinks,
  getOfficialSocialSameAs,
} from "./official-social-links";

describe("official social links", () => {
  it("lists the four official accounts in display order, each with its account name", () => {
    expect(getOfficialSocialLinks(OFFICIAL_SOCIAL_LINK_DEFAULTS)).toEqual([
      {
        key: "facebook",
        label: "Facebook",
        handle: "VerifyMzansi",
        href: "https://www.facebook.com/profile.php?id=61578385445302",
      },
      {
        key: "instagram",
        label: "Instagram",
        handle: "@verify.mzansi",
        href: "https://www.instagram.com/verify.mzansi/",
      },
      {
        key: "tiktok",
        label: "TikTok",
        handle: "@verifymzansi",
        href: "https://www.tiktok.com/@verifymzansi",
      },
      {
        key: "youtube",
        label: "YouTube",
        handle: "@VerifyMzansi",
        href: "https://www.youtube.com/@verifymzansi",
      },
    ]);
  });

  it("returns only configured links, skipping blank values", () => {
    expect(
      getOfficialSocialLinks({
        youtube: "https://www.youtube.com/@verifymzansi",
        facebook: "https://facebook.com/verifymzansi",
        instagram: "   ",
      }).map((link) => link.key)
    ).toEqual(["facebook", "youtube"]);
  });

  it("has no X or LinkedIn account", () => {
    expect(Object.keys(OFFICIAL_SOCIAL_LINK_DEFAULTS)).toEqual([
      "facebook",
      "instagram",
      "tiktok",
      "youtube",
    ]);
    const config = {
      ...OFFICIAL_SOCIAL_LINK_DEFAULTS,
      x: "https://x.com/verifymzansi",
      linkedin: "https://linkedin.com/company/verifymzansi",
    } as Record<string, string>;
    expect(getOfficialSocialSameAs(config)).toEqual(Object.values(OFFICIAL_SOCIAL_LINK_DEFAULTS));
  });

  it("builds sameAs from configured links only", () => {
    expect(
      getOfficialSocialSameAs({
        youtube: "https://youtube.com/@verifymzansi",
        tiktok: "https://tiktok.com/@verifymzansi",
      })
    ).toEqual(["https://tiktok.com/@verifymzansi", "https://youtube.com/@verifymzansi"]);
  });
});
