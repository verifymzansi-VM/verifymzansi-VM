"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Download, FileSpreadsheet, ImagePlus, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PostingTermsConsent } from "@/components/post/posting-terms-consent";
import { usePostTransport } from "@/hooks/use-post-transport";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { uploadListingImages } from "@/app/post/_lib/listing-media-upload";
import {
  SHEET_CATEGORIES,
  SHEET_MAX_BYTES,
  SHEET_MAX_ROWS,
  checkSheet,
  matchPhotos,
  sheetColumns,
  type SheetCategory,
  type SheetDraft,
  type SheetRow,
} from "@/lib/posting/spreadsheet-import";
import { runPostBulkAction } from "@/lib/posting/post-bulk-client";

type Checked = { rows: (SheetRow & { requestId: string })[]; ignoredColumns: string[] };
/** A draft made from a row: where it stands in the photo and send steps. */
type Made = {
  line: number;
  id: string;
  revision: number;
  draft: SheetDraft;
  photoNames: string[];
  photos: number;
  picked: boolean;
  note: { ok: boolean; text: string } | null;
};

/** The file as rows of cells: Excel's first sheet, or a CSV file. The
 * readers are loaded only here, when a file is chosen. */
async function readSpreadsheet(file: File): Promise<unknown[][]> {
  if (/\.csv$/i.test(file.name)) {
    const { default: Papa } = await import("papaparse");
    const parsed = Papa.parse<string[]>(await file.text(), { skipEmptyLines: "greedy" });
    return parsed.data;
  }
  const { readSheet } = await import("read-excel-file/browser");
  return (await readSheet(file)) as unknown[][];
}

function Step({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardContent className="space-y-3 py-5 text-sm">
        <h2 className="font-display text-base font-semibold">{`${number}. ${title}`}</h2>
        {children}
      </CardContent>
    </Card>
  );
}

/**
 * Spreadsheet upload (plan B4, part 4): template, upload and check, create
 * drafts, then photos matched by file name and Send for review. Row errors are
 * shown here; the owner fixes their own sheet and uploads it again.
 */
export function SpreadsheetUpload() {
  const ids = useId();
  const transport = usePostTransport();
  const [category, setCategory] = useState<SheetCategory>(SHEET_CATEGORIES[0]!.key);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [busy, setBusy] = useState<"create" | "photos" | "send" | null>(null);
  const [made, setMade] = useState<Made[]>([]);
  const [rowNotes, setRowNotes] = useState<Map<number, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [leftover, setLeftover] = useState<string[]>([]);

  const columns = sheetColumns(category);
  const ready = checked?.rows.filter((row) => row.errors.length === 0) ?? [];
  const toFix = checked?.rows.filter((row) => row.errors.length > 0) ?? [];

  async function onFile(file: File | undefined) {
    setChecked(null);
    setFileError(null);
    setMade([]);
    setRowNotes(new Map());
    if (!file) return;
    if (!/\.(xlsx|csv)$/i.test(file.name))
      return setFileError("Choose an Excel (.xlsx) or CSV file.");
    if (file.size > SHEET_MAX_BYTES) return setFileError("The file is larger than 2 MB.");
    let table: unknown[][];
    try {
      table = await readSpreadsheet(file);
    } catch {
      return setFileError("This file could not be read. Save it again as .xlsx or .csv.");
    }
    const result = checkSheet(category, table);
    if (!result.ok) return setFileError(result.error);
    if (result.rows.length === 0) return setFileError("This file has no rows to add.");
    if (result.rows.length > SHEET_MAX_ROWS)
      return setFileError(
        `This file has ${result.rows.length} rows. Upload at most ${SHEET_MAX_ROWS} at a time.`
      );
    setChecked({
      ignoredColumns: result.ignoredColumns,
      rows: result.rows.map((row) => ({ ...row, requestId: crypto.randomUUID() })),
    });
  }

  async function createDrafts() {
    if (!ready.length || !termsAccepted) return;
    setBusy("create");
    setError(null);
    try {
      const { postingTerms } = transport.fields();
      const res = await fetch("/api/foundation/post-imports", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          postingTerms,
          termsAccepted: true,
          rows: ready.map((row) => ({ postRequestId: row.requestId, ...row.draft })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.results)) {
        setError(typeof data.error === "string" ? data.error : "Your drafts could not be made.");
        return;
      }
      const byRequest = new Map(ready.map((row) => [row.requestId, row]));
      const notes = new Map<number, string>();
      const drafts: Made[] = [];
      for (const result of data.results as {
        postRequestId: string;
        ok: boolean;
        id?: string;
        revision?: number;
        message?: string;
      }[]) {
        const row = byRequest.get(result.postRequestId);
        if (!row) continue;
        if (result.ok && result.id && result.revision)
          drafts.push({
            line: row.line,
            id: result.id,
            revision: result.revision,
            draft: row.draft,
            photoNames: row.photoNames,
            photos: 0,
            picked: false,
            note: null,
          });
        else notes.set(row.line, result.message ?? "This row was not saved.");
      }
      setMade(drafts);
      setRowNotes(notes);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Network error. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  function update(id: string, change: Partial<Made>) {
    setMade((list) => list.map((item) => (item.id === id ? { ...item, ...change } : item)));
  }

  async function addPhotos(files: File[]) {
    if (!files.length) return;
    setBusy("photos");
    setError(null);
    const { matched, leftover: rest } = matchPhotos(
      made.filter((item) => item.photos === 0),
      files
    );
    setLeftover(rest.map((file) => file.name));
    for (const [item, photos] of matched) {
      try {
        const images = await uploadListingImages({
          files: photos,
          area: "listing",
          field: "images",
        });
        const { postingTerms } = transport.fields();
        const requestId = crypto.randomUUID();
        const saveDraft = () =>
          fetch(`/api/listings/${item.id}`, {
            method: "PUT",
            headers: withCsrfHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({
              ...item.draft,
              images,
              videos: [],
              postRequestId: requestId,
              postingTerms,
              expectedRevision: item.revision,
            }),
          });
        let res = await saveDraft();
        if (res.status === 429) {
          const waitSec = Math.min(5, Math.max(1, Number(res.headers?.get("Retry-After")) || 2));
          await new Promise((resolve) => window.setTimeout(resolve, waitSec * 1000));
          res = await saveDraft();
        }
        const data = await res.json().catch(() => ({}));
        if (res.ok && typeof data.revision === "number")
          update(item.id, {
            revision: data.revision,
            photos: images.length,
            picked: true,
            note: {
              ok: true,
              text: `${images.length} photo${images.length === 1 ? "" : "s"} added`,
            },
          });
        else
          update(item.id, {
            note: {
              ok: false,
              text: typeof data.error === "string" ? data.error : "Photos could not be added.",
            },
          });
      } catch (cause) {
        update(item.id, {
          note: {
            ok: false,
            text: cause instanceof Error ? cause.message : "Photos could not be added.",
          },
        });
      }
    }
    setBusy(null);
  }

  async function send() {
    const picked = made.filter((item) => item.picked);
    if (!picked.length) return;
    setBusy("send");
    const results = await runPostBulkAction(
      "send_for_review",
      picked.map((item) => ({ id: item.id, revision: item.revision }))
    );
    for (const result of results)
      update(result.id, {
        picked: false,
        note: result.ok
          ? { ok: true, text: "Sent for review" }
          : { ok: false, text: result.message },
      });
    setBusy(null);
  }

  const pickedCount = made.filter((item) => item.picked).length;
  return (
    <div className="max-w-3xl space-y-4">
      <Step number={1} title="Get the template">
        <label htmlFor={`${ids}-category`} className="block font-medium">
          Category
        </label>
        <select
          id={`${ids}-category`}
          value={category}
          onChange={(event) => {
            // The category from the fixed list, never the page's own text.
            const picked = SHEET_CATEGORIES.find((c) => c.key === event.target.value);
            if (picked) setCategory(picked.key);
            setChecked(null);
            setFileError(null);
          }}
          className="block h-11 w-full rounded-md border bg-background px-3"
        >
          {SHEET_CATEGORIES.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
        <Button asChild variant="outline" className="h-11 rounded-full">
          <a href={`/templates/spreadsheet/${category}.csv`} download>
            <Download aria-hidden="true" className="h-4 w-4" />
            Download the template
          </a>
        </Button>
        <p className="text-muted-foreground">
          Fill it in with Excel or Google Sheets, one post per row, then save it as .xlsx or .csv.
          Columns marked * are required. Up to {SHEET_MAX_ROWS} rows per file.
        </p>
        <details>
          <summary className="cursor-pointer font-medium text-link">
            What goes in each column
          </summary>
          <dl className="mt-2 space-y-1.5">
            {columns.map((column) => (
              <div key={column.header}>
                <dt className="font-medium">{column.header}</dt>
                <dd className="text-muted-foreground">{column.rule}</dd>
              </div>
            ))}
          </dl>
        </details>
      </Step>

      <Step number={2} title="Upload your file">
        <label htmlFor={`${ids}-file`} className="block font-medium">
          Spreadsheet (.xlsx or .csv, up to 2 MB)
        </label>
        <input
          id={`${ids}-file`}
          type="file"
          accept=".xlsx,.csv"
          onChange={(event) => void onFile(event.target.files?.[0])}
          className="block w-full text-sm"
        />
        {fileError ? (
          <p role="alert" className="text-destructive">
            {fileError}
          </p>
        ) : null}
        {checked ? (
          <div className="space-y-2" aria-live="polite">
            <p className="font-medium">
              <FileSpreadsheet aria-hidden="true" className="mr-1 inline h-4 w-4" />
              {`${ready.length} ready · ${toFix.length} need fixing`}
            </p>
            {checked.ignoredColumns.length ? (
              <p className="text-muted-foreground">
                {`We ignored ${checked.ignoredColumns.map((c) => `"${c}"`).join(", ")}.`}
              </p>
            ) : null}
            {toFix.length ? (
              <>
                <p className="text-muted-foreground">
                  Fix these rows in your sheet. Then upload only the fixed rows, so the others are
                  not made twice.
                </p>
                <ul className="space-y-1.5" aria-label="Rows to fix">
                  {toFix.map((row) => (
                    <li key={row.line} className="rounded-lg border border-destructive/30 p-2">
                      <span className="font-medium">{`Row ${row.line}: `}</span>
                      {row.errors.join(" ")}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        ) : null}
      </Step>

      {checked && ready.length > 0 && made.length === 0 ? (
        <Step number={3} title="Create drafts">
          <p className="text-muted-foreground">
            Drafts are private and use no slot. A post takes a slot when you send it for review.
          </p>
          <PostingTermsConsent
            id={`${ids}-terms`}
            checked={termsAccepted}
            onCheckedChange={setTermsAccepted}
            subject="posts"
          />
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : null}
          <Button
            variant="trust-verified"
            className="h-11 rounded-full"
            disabled={!termsAccepted || busy !== null}
            onClick={() => void createDrafts()}
          >
            {busy === "create" ? (
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : null}
            {`Create ${ready.length} draft${ready.length === 1 ? "" : "s"}`}
          </Button>
        </Step>
      ) : null}

      {made.length > 0 || rowNotes.size > 0 ? (
        <Step number={4} title="Add photos and send for review">
          <p>{`${made.length} draft${made.length === 1 ? "" : "s"} made.`}</p>
          {rowNotes.size ? (
            <ul className="space-y-1 text-destructive" aria-label="Rows not made">
              {[...rowNotes].map(([line, note]) => (
                <li key={line}>{`Row ${line}: ${note}`}</li>
              ))}
            </ul>
          ) : null}
          {made.length ? (
            <>
              <p className="text-muted-foreground">
                Choose all the photos named in your sheet at once. We match them by file name. Add
                any others in the edit form.
              </p>
              <label
                htmlFor={`${ids}-photos`}
                className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border px-4 font-medium"
              >
                <ImagePlus aria-hidden="true" className="h-4 w-4" />
                Choose photos
              </label>
              <input
                id={`${ids}-photos`}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={busy !== null}
                onChange={(event) => void addPhotos([...(event.target.files ?? [])])}
              />
              {busy === "photos" ? (
                <p role="status">
                  <Loader2 aria-hidden="true" className="mr-1 inline h-4 w-4 animate-spin" />
                  Uploading photos…
                </p>
              ) : null}
              {leftover.length ? (
                <p className="text-muted-foreground">{`Not in your sheet: ${leftover.join(", ")}.`}</p>
              ) : null}
              <ul className="space-y-2" aria-label="Drafts">
                {made.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center gap-3 rounded-xl border border-border/70 p-2"
                  >
                    <input
                      type="checkbox"
                      aria-label={`Send ${item.draft.title}`}
                      checked={item.picked}
                      onChange={(event) => update(item.id, { picked: event.target.checked })}
                      className="h-5 w-5 accent-brand-green-600"
                    />
                    <span className="min-w-0 flex-1 truncate font-medium">{item.draft.title}</span>
                    {item.note ? (
                      <span className={item.note.ok ? "text-link" : "text-destructive"}>
                        {item.note.text}
                      </span>
                    ) : null}
                    {item.photos === 0 ? (
                      <Link
                        href={`/post/edit-listing/${item.id}`}
                        className="font-medium text-link underline"
                      >
                        Add photos
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
              <p className="text-muted-foreground">
                Each post you send takes a slot in your package and waits for our review. A post
                needs at least one photo.
              </p>
              <Button
                variant="trust-verified"
                className="h-11 rounded-full"
                disabled={pickedCount === 0 || busy !== null}
                onClick={() => void send()}
              >
                {busy === "send" ? (
                  <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                ) : (
                  <Send aria-hidden="true" className="h-4 w-4" />
                )}
                {`Send ${pickedCount} for review`}
              </Button>
              <p>
                <Link href="/dashboard/listings" className="font-medium text-link underline">
                  Go to My posts
                </Link>
              </p>
            </>
          ) : null}
        </Step>
      ) : null}
    </div>
  );
}
