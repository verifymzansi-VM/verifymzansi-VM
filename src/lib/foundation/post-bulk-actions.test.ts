/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import { postBulkActionInput, postBulkRefusal } from "./post-bulk-actions";
import { importRowPayload, postImportInput, postImportRefusal } from "./post-imports";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("bulk post actions (plan B4)", () => {
  it("takes 1 to 50 distinct posts and one of the four actions", () => {
    const posts = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: id(i + 1), expectedRevision: 1 }));
    const parse = (action: string, n: number) =>
      postBulkActionInput.safeParse({ operationId: id(999), action, posts: posts(n) }).success;
    expect(parse("pause", 1)).toBe(true);
    expect(parse("send_for_review", 50)).toBe(true);
    expect(parse("pause", 51)).toBe(false);
    expect(parse("pause", 0)).toBe(false);
    expect(parse("delete", 1)).toBe(false);
    expect(
      postBulkActionInput.safeParse({
        operationId: id(999),
        action: "mark_sold",
        posts: [
          { id: id(1), expectedRevision: 1 },
          { id: id(1).toUpperCase(), expectedRevision: 2 },
        ],
      }).success
    ).toBe(false);
  });
  it("says why one post was not changed", () => {
    expect(postBulkRefusal("PT423", null)).toMatch(/team reviews/);
    expect(postBulkRefusal("PT409", "posting_terms_required")).toMatch(/posting terms/);
    expect(postBulkRefusal("PT409", null)).toMatch(/Reload/);
    expect(postBulkRefusal("XX000", null)).toMatch(/could not be changed/);
  });
});

describe("spreadsheet upload input (plan B4)", () => {
  const terms = { version: "posting-v6", document_hash: "a".repeat(43) };
  it("takes 1 to 100 distinct rows with the terms accepted", () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ postRequestId: id(i + 1) }));
    const parse = (n: number, termsAccepted: unknown = true) =>
      postImportInput.safeParse({ postingTerms: terms, termsAccepted, rows: rows(n) }).success;
    expect(parse(1)).toBe(true);
    expect(parse(100)).toBe(true);
    expect(parse(101)).toBe(false);
    expect(parse(0)).toBe(false);
    expect(parse(1, false)).toBe(false);
  });
  it("says why a row did not become a draft", () => {
    expect(postImportRefusal("PT429", null)).toMatch(/drafts/);
    expect(postImportRefusal("PT409", "posting_terms_changed")).toMatch(/current posting terms/);
    expect(postImportRefusal("PT409", "posting_terms_required")).toMatch(/current posting terms/);
    expect(postImportRefusal("PT409", "post_request_changed")).toMatch(/row changed/);
    expect(postImportRefusal("22023", null)).toMatch(/Check this row/);
  });
  it("stages a row without photos as a draft with no media", () => {
    const payload = importRowPayload(
      {
        postRequestId: id(1),
        category: "other_items",
        title: "Wooden table",
        description: "Solid wood table, seats six, small scratch on one leg.",
        price_zar: 1500,
        price_mode: "amount",
        negotiable: false,
        province: "Gauteng",
        city: "Pretoria",
        contactMethods: ["form"],
        attributes: {},
      },
      id(1),
      terms,
      null
    );
    expect(payload.media).toEqual([]);
    expect(payload.presentation_media).toEqual([]);
    expect(payload.context).toMatchObject({
      kind: "listing",
      area: "market",
      category: "other_items",
    });
  });
});
