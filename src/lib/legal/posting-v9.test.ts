// posting-v9 is posting-v8 with South African ID-only verification wording
// (no passports accepted) and "Viewed by VerifyMzansi" badges (replacing the
// older "Seen by VerifyMzansi" stickers wording). Every other paragraph is
// unchanged.
import { describe, expect, it } from "vitest";
import manifest from "./terms-documents/catalogue.json";
import { getPublishedPostingTerms } from "./published-posting-terms";

const v8 = getPublishedPostingTerms("posting-v8")!;
const v9 = getPublishedPostingTerms("posting-v9")!;
const section = (id: string) => v9.sections.find((entry) => entry.id === id)!.content;
const text = v9.sections.flatMap((entry) => entry.content).join("\n");

const CHANGED_PARAGRAPHS = new Set([
  "verification-signals[0]",
  "verification-signals[1]",
  "verification-signals[3]",
  "verification-signals[5]",
  "packages[2]",
  "social-share[5]",
]);

describe("posting-v9", () => {
  it("is the site's one set of Terms, with its pinned hash", () => {
    expect(manifest.active_version).toBe("posting-v9");
    expect(v9.document_hash).toBe("hCbFz8tn6t8dbSh4GsW4bRC5t1FFY-K7e-tetdbiFmM");
    expect(text).not.toMatch(/version/i);
  });

  it("keeps v8's sections and paragraphs except for the SA ID-only and Viewed badge wording", () => {
    expect(v9.sections.map((entry) => entry.id)).toEqual(v8.sections.map((e) => e.id));
    for (const old of v8.sections) {
      const now = v9.sections.find((entry) => entry.id === old.id)!;
      expect(now.title).toBe(old.title);
      old.content.forEach((line, i) => {
        if (!CHANGED_PARAGRAPHS.has(`${old.id}[${i}]`)) {
          expect(now.content[i], `${old.id}[${i}]`).toBe(line);
        }
      });
      expect(now.content.length).toBe(old.content.length);
    }
    expect(v9.privacy_path).toBe(v8.privacy_path);
    expect(v9.company_details_path).toBe(v8.company_details_path);
  });

  it("states SA ID-only review and Viewed by VerifyMzansi badges consistently", () => {
    const checks = section("verification-signals").join("\n");
    expect(checks).toContain("South African ID (Smart ID card or green barcoded ID book)");
    expect(checks).toContain("Passports and foreign documents are not accepted.");
    expect(checks).toContain("Viewed by VerifyMzansi (optional, any business)");
    expect(checks).toContain(
      "The CIPC registered and Viewed by VerifyMzansi badges last 12 months"
    );
    expect(text).not.toMatch(/SA passport/i);
    expect(text).not.toMatch(/\bSeen by VerifyMzansi\b/);
    expect(text).not.toMatch(/sticker/i);
  });
});
