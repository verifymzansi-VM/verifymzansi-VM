import reference from "../domains/taxonomy/reference.json";
import { listingSchema } from "../validations/listing";
import { resolveRestoredLocality } from "../foundation/restored-locality";

/**
 * Spreadsheet upload (plan B4, part 4; docs/plans/spreadsheet-upload D4-D10):
 * one template per Mzansi Market category, made from the category list the
 * post form uses, and the row check the upload page runs in the browser. The
 * server checks every row again with the post form's own rules
 * (/api/foundation/post-imports), so this check is only for speed and words.
 */

/** Rows in one file (D7) and the photo names one row may list. */
export const SHEET_MAX_ROWS = 100;
export const SHEET_MAX_BYTES = 2 * 1024 * 1024;
const SHEET_MAX_PHOTOS = 10;

type Field = (typeof reference.listingFields)[number];
type Category = (typeof reference.categories)[number];

/** The 11 Mzansi Market categories, in the post form's order. */
export const SHEET_CATEGORIES = reference.categories
  .filter((c: Category) => c.kind === "listing" && c.area === "market")
  .map((c: Category) => ({ key: c.key, label: c.label }));

export type SheetCategory = (typeof SHEET_CATEGORIES)[number]["key"];

/** As the post forms: no condition for jobs, vehicle parts or property. */
const NO_CONDITION = new Set(["jobs_services", "auto_parts", "property"]);

export type SheetColumn = {
  /** Heading in the template; matched without case, "*" or a unit. */
  header: string;
  required: boolean;
  /** How to fill it in, shown on the upload page. */
  rule: string;
  read: (value: string, row: SheetDraft) => string | null;
  /** What the template's example row shows (blank when optional). */
  example?: string;
};

/** What a row becomes: the post form's listing fields (no photos yet). */
export type SheetDraft = {
  category: SheetCategory;
  title: string;
  description: string;
  price_zar: number;
  price_mode: "amount" | "free" | "on_request";
  negotiable: boolean;
  province: string;
  city: string;
  town?: string;
  condition?: string;
  contactMethods: string[];
  attributes: Record<string, string | number | boolean>;
};

const YES = new Set(["yes", "y", "true", "1"]);
const NO = new Set(["no", "n", "false", "0"]);
const fold = (value: string) => value.trim().toLowerCase();

function readYesNo(value: string): boolean | "invalid" {
  if (YES.has(fold(value))) return true;
  if (NO.has(fold(value))) return false;
  return "invalid";
}

/** A number as people type it: "12 000", "12000.50", "R12000". */
function readNumber(value: string): number | null {
  const cleaned = value.replace(/^r\s*/i, "").replace(/[\s,]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

function optionsOf(field: Field) {
  // A plain string option is its own label (vehicle makes, part types, devices).
  return ((field as { options?: (string | { value: string; label: string })[] }).options ?? []).map(
    (o) => (typeof o === "string" ? { value: o, label: o } : o)
  );
}

function choiceList(field: Field) {
  return optionsOf(field)
    .map((o) => o.label)
    .join(", ");
}

function headerOf(field: Field) {
  const unit = (field as { unit?: string }).unit;
  const shown = unit && unit !== "ZAR_cents" ? ` (${unit})` : unit === "ZAR_cents" ? " (R)" : "";
  return `${field.label}${shown}${field.required ? " *" : ""}`;
}

function attributeColumn(field: Field): SheetColumn {
  const options = optionsOf(field);
  const closed = field.renderer === "select";
  const rule =
    field.renderer === "boolean"
      ? "Yes or No"
      : field.renderer === "number" || field.renderer === "money"
        ? "A number"
        : field.key === "available_from" || field.key === "application_deadline"
          ? "A date as YYYY-MM-DD"
          : options.length
            ? `${closed ? "One of" : "For example"}: ${choiceList(field)}`
            : "Text";
  const minimum = (field.validation as { minimum?: number }).minimum;
  return {
    header: headerOf(field),
    required: field.required,
    rule,
    // The example row fills the required details only.
    example: !field.required
      ? undefined
      : field.renderer === "boolean"
        ? "No"
        : field.renderer === "number" || field.renderer === "money"
          ? field.key === "year"
            ? "2018"
            : String(Math.max(minimum ?? 1, 1))
          : (options[0]?.label ?? "Example"),
    read(value, row) {
      const label = field.label;
      if (field.renderer === "boolean") {
        const answer = readYesNo(value);
        if (answer === "invalid") return `${label}: write Yes or No.`;
        row.attributes[field.sourceKey] = answer;
        return null;
      }
      if (field.renderer === "number" || field.renderer === "money") {
        const number = readNumber(value);
        if (number === null) return `${label}: "${value}" isn't a number. Write it as 12000.`;
        row.attributes[field.sourceKey] = number;
        return null;
      }
      const match = options.find(
        (o) => fold(o.label) === fold(value) || fold(o.value) === fold(value)
      );
      if (closed && !match)
        return `${label}: "${value}" isn't one of the choices. Pick ${choiceList(field)}.`;
      row.attributes[field.sourceKey] = match ? match.value : value.trim();
      return null;
    },
  };
}

const CONDITIONS = [
  ["new", "New"],
  ["like_new", "Like new"],
  ["good", "Good"],
  ["fair", "Fair"],
  ["for_parts", "For parts"],
] as const;

/** The template's columns for one category, in order. */
export function sheetColumns(category: SheetCategory): SheetColumn[] {
  const jobs = category === "jobs_services";
  const columns: SheetColumn[] = [
    {
      header: "Title *",
      required: true,
      example: SHEET_EXAMPLE_TITLE,
      rule: "5 to 100 characters",
      read: (value, row) => ((row.title = value.trim()), null),
    },
    {
      header: "Description *",
      required: true,
      example: "What it is, its condition and what is included. One post per row.",
      rule: "20 to 5,000 characters",
      read: (value, row) => ((row.description = value.trim()), null),
    },
    {
      header: jobs ? "Salary (R)" : "Price (R) *",
      required: !jobs,
      example: jobs ? "On request" : "12000",
      rule: jobs
        ? 'A number such as 12000, or "On request"'
        : 'A number such as 12000 or 12000.50, or "Free" or "On request"',
      read(value, row) {
        const word = fold(value);
        if (word === "free" && !jobs) return ((row.price_mode = "free"), null);
        if (word === "on request") return ((row.price_mode = "on_request"), null);
        const number = readNumber(value);
        if (number === null || number <= 0)
          return `Price: "${value}" isn't a number. Write it as 12000.`;
        row.price_mode = "amount";
        row.price_zar = number;
        return null;
      },
    },
  ];
  if (!jobs)
    columns.push({
      header: "Negotiable",
      required: false,
      example: "No",
      rule: "Yes or No. Only with an amount",
      read(value, row) {
        const answer = readYesNo(value);
        if (answer === "invalid") return "Negotiable: write Yes or No.";
        row.negotiable = answer;
        return null;
      },
    });
  columns.push(
    {
      header: "Province *",
      required: true,
      example: "Gauteng",
      rule: reference.provinces.map((p) => p.label).join(", "),
      read: (value, row) => ((row.province = value.trim()), null),
    },
    {
      header: "City or town *",
      required: true,
      example: "Johannesburg",
      rule: "A city or town in that province, as on the post form",
      read: (value, row) => ((row.city = value.trim()), null),
    },
    {
      header: "Suburb",
      required: false,
      rule: "Up to 120 characters",
      read: (value, row) => ((row.town = value.trim()), null),
    }
  );
  if (!NO_CONDITION.has(category))
    columns.push({
      header: "Condition",
      required: false,
      example: "Good",
      rule: CONDITIONS.map(([, label]) => label).join(", "),
      read(value, row) {
        const match = CONDITIONS.find(
          ([key, label]) => fold(label) === fold(value) || key === fold(value)
        );
        if (!match)
          return `Condition: "${value}" isn't one of the choices. Pick ${CONDITIONS.map(([, l]) => l).join(", ")}.`;
        row.condition = match[0];
        return null;
      },
    });
  columns.push({
    header: "Contact by WhatsApp or call",
    required: false,
    example: "WhatsApp",
    rule: "WhatsApp, Call, Both or blank. Private messages are always on",
    read(value, row) {
      const word = fold(value);
      const methods =
        word === "both"
          ? ["call", "whatsapp"]
          : word === "whatsapp"
            ? ["whatsapp"]
            : word === "call"
              ? ["call"]
              : null;
      if (!methods)
        return "Contact by WhatsApp or call: write WhatsApp, Call, Both or leave it blank.";
      row.contactMethods = [...methods, "form"];
      return null;
    },
  });
  for (const field of reference.listingFields)
    if (field.category === category && field.key !== "condition" && field.renderer !== "checklist")
      columns.push(attributeColumn(field));
  columns.push({
    header: "Photo file names",
    required: false,
    example: "photo-1.jpg, photo-2.jpg",
    rule: `Up to ${SHEET_MAX_PHOTOS} file names, separated by commas, for example hilux-1.jpg, hilux-2.jpg`,
    read: () => null,
  });
  return columns;
}

/** The title of the template's example row; a row with it is never imported. */
export const SHEET_EXAMPLE_TITLE = "EXAMPLE: delete this row";

const csvCell = (value: string) =>
  /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The template file: the column headings and one example row. */
export function sheetTemplateCsv(category: SheetCategory): string {
  const columns = sheetColumns(category);
  return `${columns.map((c) => csvCell(c.header)).join(",")}\n${columns
    .map((c) => csvCell(c.example ?? ""))
    .join(",")}\n`;
}

const headingKey = (value: string) =>
  value
    .replace(/\*/g, "")
    .replace(/\([^)]*\)/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

export type SheetRow = {
  /** The row number as the spreadsheet shows it (headings are row 1). */
  line: number;
  draft: SheetDraft;
  photoNames: string[];
  errors: string[];
};

export type SheetCheck =
  { ok: false; error: string } | { ok: true; rows: SheetRow[]; ignoredColumns: string[] };

/** A cell as text: numbers as typed, dates as YYYY-MM-DD. */
function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  return String(value).trim();
}

/** A placeholder photo for the row check only (the post form needs one):
 * drafts get their photos afterwards, and the server drops it. */
export const SHEET_CHECK_PHOTO =
  "https://media.verifymzansi.com/media/00000000-0000-4000-8000-000000000000";

/**
 * Checks every row of one file (first row = headings) against the category's
 * columns and the post form's rules. Errors stop a row, never the file.
 */
export function checkSheet(category: SheetCategory, table: unknown[][]): SheetCheck {
  const [headings = [], ...body] = table;
  const columns = sheetColumns(category);
  const byKey = new Map(columns.map((c) => [headingKey(c.header), c]));
  const used = new Map<number, SheetColumn>();
  const ignoredColumns: string[] = [];
  headings.forEach((heading, index) => {
    const text = cellText(heading);
    if (!text) return;
    const column = byKey.get(headingKey(text));
    if (column) used.set(index, column);
    else ignoredColumns.push(text);
  });
  const missing = columns.filter((c) => c.required && ![...used.values()].includes(c));
  if (missing.length)
    return {
      ok: false,
      error: `This file has no ${missing.map((c) => `"${headingKey(c.header)}"`).join(", ")} column. Use the template for this category.`,
    };
  const photoIndex = [...used.entries()].find(([, c]) => c.header === "Photo file names")?.[0];
  const rows: SheetRow[] = [];
  body.forEach((cells, index) => {
    if (!cells.some((cell) => cellText(cell) !== "")) return;
    const draft: SheetDraft = {
      category,
      title: "",
      description: "",
      price_zar: 0,
      price_mode: category === "jobs_services" ? "on_request" : "amount",
      negotiable: false,
      province: "",
      city: "",
      contactMethods: ["form"],
      attributes: {},
    };
    const errors: string[] = [];
    for (const [cellIndex, column] of used) {
      const text = cellText(cells[cellIndex]);
      if (text.startsWith("=")) {
        errors.push(`${headingKey(column.header)}: remove the formula from this cell.`);
        continue;
      }
      if (!text) {
        if (column.required) errors.push(`${column.header.replace(" *", "")} is missing.`);
        continue;
      }
      const problem = column.read(text, draft);
      if (problem) errors.push(problem);
    }
    const photoNames =
      photoIndex === undefined
        ? []
        : cellText(cells[photoIndex])
            .split(",")
            .map((name) => name.trim())
            .filter(Boolean);
    if (photoNames.some((name) => /^https?:|^www\./i.test(name)))
      errors.push("Photo file names: photo links aren't supported. Add the photo files instead.");
    if (photoNames.length > SHEET_MAX_PHOTOS)
      errors.push(`Photo file names: at most ${SHEET_MAX_PHOTOS} photos per post.`);
    if (fold(draft.title) === fold(SHEET_EXAMPLE_TITLE)) {
      // The template's example row, left in: never a draft.
      rows.push({
        line: index + 2,
        draft,
        photoNames,
        errors: ["This is the template's example row: delete it, or write your own post over it."],
      });
      return;
    }
    if (draft.negotiable && draft.price_mode !== "amount")
      errors.push("Negotiable: only with an amount.");
    if (!errors.length) errors.push(...formErrors(draft));
    rows.push({ line: index + 2, draft, photoNames, errors });
  });
  return { ok: true, rows, ignoredColumns };
}

/** The post form's own rules for the row's fields. */
function formErrors(draft: SheetDraft): string[] {
  const errors: string[] = [];
  try {
    resolveRestoredLocality(draft.province, draft.city);
  } catch {
    errors.push(
      `City or town: we don't know "${draft.city}" in "${draft.province}". Pick a city or town from the post form, or use the nearest one.`
    );
  }
  const parsed = listingSchema.safeParse({ ...draft, images: [SHEET_CHECK_PHOTO] });
  if (!parsed.success)
    for (const issue of parsed.error.issues.slice(0, 3)) {
      const key = String(issue.path[issue.path.length - 1] ?? "");
      const field = reference.listingFields.find(
        (f) => f.category === draft.category && f.sourceKey === key
      );
      errors.push(field ? `${field.label}: ${issue.message}` : issue.message);
    }
  return errors;
}

/** The photo files the owner chose, matched to drafts by name (any case). */
export function matchPhotos<T extends { photoNames: string[] }>(
  drafts: T[],
  files: File[]
): { matched: Map<T, File[]>; leftover: File[] } {
  const byName = new Map(files.map((file) => [file.name.trim().toLowerCase(), file]));
  const used = new Set<File>();
  const matched = new Map<T, File[]>();
  for (const draft of drafts) {
    const found = draft.photoNames
      .map((name) => byName.get(name.toLowerCase()))
      .filter((file): file is File => Boolean(file));
    if (found.length) {
      matched.set(draft, found);
      found.forEach((file) => used.add(file));
    }
  }
  return { matched, leftover: files.filter((file) => !used.has(file)) };
}
