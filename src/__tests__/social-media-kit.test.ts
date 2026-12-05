import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OFFICIAL_SOCIAL_LINK_DEFAULTS } from "@/lib/official-social-links";

const root = process.cwd();
const headers = readFileSync(join(root, "public/_headers"), "utf8");
const kit = readFileSync(join(root, "public/social/social-media-export.html"), "utf8");

/** The header lines of one `_headers` rule (the indented lines after its path). */
function headerRule(path: string): string[] {
  const lines = headers.split("\n");
  const start = lines.indexOf(path);
  if (start === -1) return [];
  const rule: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!/^\s+\S/.test(line)) break;
    rule.push(line.trim());
  }
  return rule;
}

describe("the internal social media kit (public/social)", () => {
  it("is kept out of search results by header and by meta tag", () => {
    expect(headerRule("/social/*")).toContain("X-Robots-Tag: noindex, nofollow");
    expect(kit).toContain('<meta name="robots" content="noindex, nofollow" />');
  });

  it("is the VerifyMzansi Social Media Kit, for the four official accounts only", () => {
    expect(kit).toContain("<title>VerifyMzansi Social Media Kit</title>");
    for (const url of Object.values(OFFICIAL_SOCIAL_LINK_DEFAULTS)) {
      expect(kit).toContain(url);
    }
    expect(kit).not.toMatch(/linkedin|twitter/i);
    expect(kit).not.toContain('id: "twitter"');
  });

  it("has the sizes, pillars, caption templates and link tag format", () => {
    expect(kit).toContain("2560 × 1440 px");
    expect(kit).toContain("1546 × 423 px");
    for (const id of ["instagram", "tiktok", "facebook", "youtube"]) {
      expect(kit).toContain(`id: "${id}"`);
    }
    expect(kit).toContain("Safe trading and scams");
    expect(kit).toContain("Listed on VerifyMzansi");
    expect(kit).toContain(
      "?utm_source=&lt;platform&gt;&amp;utm_medium=social&amp;utm_campaign=&lt;name&gt;"
    );
  });

  it("links posts at their public addresses", () => {
    expect(kit).not.toMatch(/verifymzansi\.com\/post\//);
    expect(kit).toContain("https://verifymzansi.com/listing/[id]?utm_source=facebook");
    expect(kit).toContain("<code>/mzansi-business/[id]</code>");
    expect(kit).toContain("<code>/tourism-events/[id]</code>");
  });

  it("does not call a business verified, trusted or guaranteed in its copy", () => {
    const copy = Array.from(kit.matchAll(/class="copy-text"[^>]*>([\s\S]*?)<\/div>/g)).map(
      (match) => match[1]
    );
    expect(copy.length).toBeGreaterThan(10);
    for (const text of copy) {
      expect(text).not.toMatch(/\b(verified|trusted|guaranteed?|verification-first)\b/i);
    }
  });
});
