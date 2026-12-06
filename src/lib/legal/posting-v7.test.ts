// posting-v7 (launch checklist item 88, plan B5) is posting-v6 plus what the
// "Member of" an institution badge means and what an institution sees, and
// that a suspended programme ends its sponsored places at once; each package
// and enforcement rule is stated once and the old "standard placement" line
// about free posts is gone. Every other paragraph is unchanged.
import { describe, expect, it } from "vitest";
import manifest from "./terms-documents/catalogue.json";
import { getPublishedPostingTerms } from "./published-posting-terms";

const v6 = getPublishedPostingTerms("posting-v6")!;
const v7 = getPublishedPostingTerms("posting-v7")!;
const section = (id: string) => v7.sections.find((entry) => entry.id === id)!.content;
const text = v7.sections.flatMap((entry) => entry.content).join("\n");

describe("posting-v7", () => {
  it("is published with its pinned hash", () => {
    // posting-v8 (social media sharing) replaces it as the active version.
    expect(Object.hasOwn(manifest.versions, "posting-v7")).toBe(true);
    expect(v7.document_hash).toBe("LSR8LKX3bez0ozupjL1O6x3PJqULYSjl3KoIj3BJ7PY");
    expect(text).not.toMatch(/version/i);
  });

  it("keeps v6's sections, and every v6 paragraph except the ones it trims", () => {
    expect(v7.sections.map((entry) => entry.id)).toEqual(v6.sections.map((entry) => entry.id));
    expect(v7.sections.map((entry) => entry.title)).toEqual(
      v6.sections.map((entry) => entry.title)
    );
    const rewritten = new Set([
      "prohibited-content[10]",
      "payments[4]",
      "payments[10]",
      "packages[1]",
      "packages[4]",
      "packages[9]",
      "packages[10]",
      "trials[2]",
    ]);
    let added = 0;
    for (const old of v6.sections) {
      const now = v7.sections.find((entry) => entry.id === old.id)!;
      old.content.forEach((line, i) => {
        if (!rewritten.has(`${old.id}[${i}]`))
          expect(now.content, `${old.id}[${i}]`).toContain(line);
      });
      added += now.content.length - old.content.length;
    }
    // Two new paragraphs, both under "What our checks mean".
    expect(added).toBe(2);
    expect(section("verification-signals").length).toBe(
      v6.sections.find((entry) => entry.id === "verification-signals")!.content.length + 2
    );
    expect(v7.privacy_path).toBe(v6.privacy_path);
    expect(v7.company_details_path).toBe(v6.company_details_path);
  });

  it("says what the institution badge means and what an institution sees", () => {
    const signals = section("verification-signals").join("\n");
    for (const rule of [
      "• Member of an institution (optional, paid posts only)",
      "confirmed to us that the business is its member",
      "VerifyMzansi checks the person's ID, not the membership",
      "only on a post in a slot or package you paid for, or in that organisation's own sponsored place, never on a free post",
      "an organisation (an institution or a sponsor), you consent to its administrators seeing your business name, category and location; whether your ID has been reviewed; the reason, member number and replies you give in your application; your posts and their status",
      "total views and enquiries across the posts that show its badge",
      "your verified legal name only if you choose to share it",
      "It never sees your ID document, selfie or verification records",
    ])
      expect(signals).toContain(rule);
  });

  it("says a suspended programme ends its sponsored places at once", () => {
    expect(section("payments").join("\n")).toContain(
      "If we suspend a programme, for example for abuse, its sponsored places end at once, places still waiting to start are cancelled, and the posts in its places are hidden"
    );
  });

  it("states each trimmed rule once and drops the placement line", () => {
    const count = (phrase: string) => text.split(phrase).length - 1;
    expect(count("we never charge you automatically")).toBe(1);
    expect(count("Paid visibility starts")).toBe(0);
    expect(count("A new post and an ended post brought back each count")).toBe(1);
    expect(count("Package slots cost")).toBe(0);
    expect(count("20 business days to remedy")).toBe(0);
    expect(count("reactivate them within 3 days")).toBe(0);
    expect(text).not.toMatch(/standard placement|add-on|urgent|boost|featured/i);
  });
});
