// posting-v8 (social media plan, WP6) is posting-v7 with the licence
// paragraph of "Promotion & distribution rights" excluding our social media
// accounts (plan 6.1a) and a new section "Sharing your post on our social
// media" (plan 6.1b). Every other paragraph is unchanged.
import { describe, expect, it } from "vitest";
import manifest from "./terms-documents/catalogue.json";
import { getPublishedPostingTerms } from "./published-posting-terms";

const v7 = getPublishedPostingTerms("posting-v7")!;
const v8 = getPublishedPostingTerms("posting-v8")!;
const section = (id: string) => v8.sections.find((entry) => entry.id === id)!.content;
const text = v8.sections.flatMap((entry) => entry.content).join("\n");

describe("posting-v8", () => {
  it("is published with its pinned hash", () => {
    // posting-v9 (SA ID-only & Viewed by VerifyMzansi badge wording) replaces it as the active version.
    expect(Object.hasOwn(manifest.versions, "posting-v8")).toBe(true);
    expect(v8.document_hash).toBe("g_BuVTpXt59Uq1obnIdX9g2Ni9-4uyKDp3kY1S3PFyk");
    expect(text).not.toMatch(/version/i);
  });

  it("keeps v7's sections and paragraphs, adding social-share after promotion-rights", () => {
    const ids = v8.sections.map((entry) => entry.id);
    expect(ids.filter((id) => id !== "social-share")).toEqual(v7.sections.map((e) => e.id));
    expect(ids.indexOf("social-share")).toBe(ids.indexOf("promotion-rights") + 1);
    for (const old of v7.sections) {
      const now = v8.sections.find((entry) => entry.id === old.id)!;
      expect(now.title).toBe(old.title);
      old.content.forEach((line, i) => {
        if (`${old.id}[${i}]` !== "promotion-rights[1]")
          expect(now.content[i], `${old.id}[${i}]`).toBe(line);
      });
      expect(now.content.length).toBe(old.content.length);
    }
    expect(v8.privacy_path).toBe(v7.privacy_path);
    expect(v8.company_details_path).toBe(v7.company_details_path);
  });

  it("excludes our social media accounts from the general licence", () => {
    const licence = section("promotion-rights")[1]!;
    expect(licence).toContain(
      "on the Platform, including the preview shown when anyone shares a link to them, to run and promote the Platform."
    );
    expect(licence).toContain(
      "This licence does not let us publish your post, or a link to it, on our own social media accounts: we do that only if you choose yes for that post (see Sharing your post on our social media)."
    );
  });

  it("states the sharing choice, its limits and removal", () => {
    const share = v8.sections.find((entry) => entry.id === "social-share")!;
    expect(share.title).toBe("Sharing your post on our social media");
    const body = share.content.join("\n");
    for (const rule of [
      "If you have not chosen, the answer is no. You can change it at any time in your dashboard.",
      "(Facebook, Instagram, TikTok and YouTube)",
      "with cropping, shortening and captions",
      "we do not name individual sellers",
      "store content outside South Africa under their own terms",
      "We do not add your phone number, email address, ID or passport, selfie or home address",
      "we do not share photos or videos in which a child can be identified",
      "remove what we have published on our accounts within 5 working days",
      "Sharing is our editorial choice: saying yes does not mean your post will be shared. Sharing is free.",
      "with the written consent of everyone who appears",
    ])
      expect(body).toContain(rule);
    // One level of bullets only, under "If you say yes".
    const bullets = share.content.filter((line) => line.startsWith("• "));
    expect(bullets).toHaveLength(3);
    expect(share.content.indexOf(bullets[0]!)).toBe(2);
    expect(share.content[1]).toMatch(/^If you say yes\./);
  });
});
