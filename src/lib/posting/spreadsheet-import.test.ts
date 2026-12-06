import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  SHEET_CATEGORIES,
  SHEET_EXAMPLE_TITLE,
  checkSheet,
  matchPhotos,
  sheetColumns,
  sheetTemplateCsv,
} from "./spreadsheet-import";

const headers = (category: Parameters<typeof sheetColumns>[0]) =>
  sheetColumns(category).map((c) => c.header);

function sheet(category: Parameters<typeof sheetColumns>[0], row: Record<string, string>) {
  const columns = headers(category);
  return [columns, columns.map((h) => row[h] ?? "")];
}

const base = {
  "Title *": "Toyota Hilux 2.8 GD-6",
  "Description *": "One owner, full service history, no accidents. Tow bar fitted.",
  "Price (R) *": "R 425 000",
  "Province *": "gauteng",
  "City or town *": "Pretoria",
};

describe("spreadsheet templates", () => {
  it("has one current template file per Mzansi Market category", () => {
    expect(SHEET_CATEGORIES).toHaveLength(11);
    for (const { key } of SHEET_CATEGORIES) {
      const file = path.join(process.cwd(), "public", "templates", "spreadsheet", `${key}.csv`);
      expect(
        readFileSync(file, "utf8").replace(/\r\n/g, "\n"),
        `${key}: run pnpm templates:spreadsheet`
      ).toBe(sheetTemplateCsv(key));
    }
  });

  it("shows one example row that is never imported, and passes once it is written over (finding 296)", () => {
    for (const { key } of SHEET_CATEGORIES) {
      expect(sheetTemplateCsv(key).trimEnd().split("\n")).toHaveLength(2);
      const columns = sheetColumns(key);
      const example = columns.map((c) => c.example ?? "");
      const left = checkSheet(key, [headers(key), example]);
      expect(left.ok && left.rows[0]!.errors, key).toEqual([
        "This is the template's example row: delete it, or write your own post over it.",
      ]);
      const own = example.map((value) => (value === SHEET_EXAMPLE_TITLE ? "My first post" : value));
      const written = checkSheet(key, [headers(key), own]);
      expect(written.ok && written.rows[0]!.errors, key).toEqual([]);
    }
  });

  it("leaves checklist details and jobs' condition out", () => {
    expect(headers("vehicles")).not.toContain("Extras");
    expect(headers("jobs_services")).not.toContain("Condition");
    expect(headers("jobs_services")).toContain("Salary (R)");
  });
});

describe("checkSheet", () => {
  it("turns a good row into the post form's fields", () => {
    const result = checkSheet(
      "vehicles",
      sheet("vehicles", {
        ...base,
        Negotiable: "yes",
        "Make *": "Toyota",
        "Model *": "Hilux",
        "Year *": "2019",
        "Mileage (km) *": "120 000",
        "Transmission *": "manual",
        "Fuel Type *": "Diesel",
        "Service History *": "Full",
        "Contact by WhatsApp or call": "Both",
        "Photo file names": "hilux-1.jpg, Hilux-2.JPG",
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [row] = result.rows;
    expect(row!.errors).toEqual([]);
    expect(row!.line).toBe(2);
    expect(row!.photoNames).toEqual(["hilux-1.jpg", "Hilux-2.JPG"]);
    expect(row!.draft).toMatchObject({
      price_mode: "amount",
      price_zar: 425000,
      negotiable: true,
      contactMethods: ["call", "whatsapp", "form"],
      attributes: { make: "Toyota", year: 2019, mileage_km: 120000, transmission: "manual" },
    });
  });

  it("names the column and how to fix it, row by row", () => {
    const result = checkSheet(
      "vehicles",
      sheet("vehicles", {
        ...base,
        "Price (R) *": "R12k",
        "Make *": "Toyota",
        "Model *": "Hilux",
        "Mileage (km) *": "1",
        "Transmission *": "Auto",
        "Fuel Type *": "Diesel",
        "Service History *": "Full",
      })
    );
    if (!result.ok) throw new Error("file refused");
    expect(result.rows[0]!.errors).toEqual(
      expect.arrayContaining([
        'Price: "R12k" isn\'t a number. Write it as 12000.',
        "Year is missing.",
        expect.stringContaining('Transmission: "Auto" isn\'t one of the choices'),
      ])
    );
  });

  it("refuses formulas, web links and unknown towns, and skips empty rows", () => {
    const columns = headers("other_items");
    const result = checkSheet("other_items", [
      [...columns, "Cost price"],
      columns.map((h) => ({ ...base, "Title *": "=SUM(A1)" })[h] ?? ""),
      columns.map(() => ""),
      columns.map(
        (h) =>
          ({ ...base, "City or town *": "Joburg CBD", "Photo file names": "https://x.test/a.jpg" })[
            h
          ] ?? ""
      ),
    ]);
    if (!result.ok) throw new Error("file refused");
    expect(result.ignoredColumns).toEqual(["Cost price"]);
    expect(result.rows.map((r) => r.line)).toEqual([2, 4]);
    expect(result.rows[0]!.errors[0]).toContain("remove the formula");
    expect(result.rows[1]!.errors).toEqual([
      "Photo file names: photo links aren't supported. Add the photo files instead.",
    ]);
  });

  it("refuses a file without the category's required columns", () => {
    expect(checkSheet("property", [["Title", "Description"]])).toMatchObject({ ok: false });
  });
});

describe("matchPhotos", () => {
  it("matches file names in any case and returns the rest", () => {
    const a = new File(["a"], "Hilux-1.JPG");
    const b = new File(["b"], "spare.jpg");
    const drafts = [{ photoNames: ["hilux-1.jpg"] }, { photoNames: ["missing.jpg"] }];
    const { matched, leftover } = matchPhotos(drafts, [a, b]);
    expect(matched.get(drafts[0]!)).toEqual([a]);
    expect(matched.has(drafts[1]!)).toBe(false);
    expect(leftover).toEqual([b]);
  });
});
