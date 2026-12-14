import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import manifest from "./legal/terms-documents/catalogue.json";
import { getPublishedPostingTerms } from "./legal/published-posting-terms";
import {
  SOCIAL_SHARE_TERMS_VERSIONS,
  SOCIAL_SHARE_WORDING,
  SOCIAL_SHARE_WORDING_SHA256,
  SOCIAL_SHARE_WORDING_VERSION,
  socialShareOffered,
} from "./social-share";

describe("social media sharing", () => {
  it("is offered exactly by the posting terms versions with a social-share section", () => {
    const withSection = Object.keys(manifest.versions).filter((version) =>
      getPublishedPostingTerms(version)!.sections.some((section) => section.id === "social-share")
    );
    expect([...SOCIAL_SHARE_TERMS_VERSIONS].sort()).toEqual(withSection.sort());
    expect(socialShareOffered("posting-v9")).toBe(true);
    expect(socialShareOffered("posting-v8")).toBe(true);
    expect(socialShareOffered("posting-v7")).toBe(false);
    expect(socialShareOffered(null)).toBe(false);
  });

  it("records a new wording version whenever the question's wording changes", () => {
    const digest = createHash("sha256")
      .update(JSON.stringify(SOCIAL_SHARE_WORDING))
      .digest("base64url");
    // When this fails, the wording changed: give it a new
    // SOCIAL_SHARE_WORDING_VERSION and record this digest beside it.
    expect({ version: SOCIAL_SHARE_WORDING_VERSION, digest }).toEqual({
      version: SOCIAL_SHARE_WORDING_VERSION,
      digest: SOCIAL_SHARE_WORDING_SHA256,
    });
    expect(SOCIAL_SHARE_WORDING_VERSION).toMatch(/^[a-z0-9][a-z0-9-]{0,39}$/);
  });

  it("links to the Terms section it summarises", () => {
    expect(SOCIAL_SHARE_WORDING.linkHref).toBe("/terms#social-share");
  });
});
