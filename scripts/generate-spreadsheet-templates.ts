// Writes the spreadsheet upload templates (plan B4, part 4; D18): one CSV per
// Mzansi Market category in public/templates/spreadsheet/, made from the
// category list the post form uses. src/lib/posting/spreadsheet-import.test.ts
// fails when a template and the category list disagree; run
// `pnpm templates:spreadsheet` after changing categories or their details.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SHEET_CATEGORIES, sheetTemplateCsv } from "../src/lib/posting/spreadsheet-import";

const dir = path.join(process.cwd(), "public", "templates", "spreadsheet");
mkdirSync(dir, { recursive: true });
for (const { key } of SHEET_CATEGORIES)
  writeFileSync(path.join(dir, `${key}.csv`), sheetTemplateCsv(key));
process.stdout.write(`Wrote ${SHEET_CATEGORIES.length} templates to ${dir}\n`);
