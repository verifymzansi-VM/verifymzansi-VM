"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import type { FoundationOrganisationReport } from "@/lib/foundation/organisations";

const SECTIONS: ReadonlyArray<[keyof FoundationOrganisationReport["by_section"], string]> = [
  ["market", "Mzansi Market"],
  ["business", "Mzansi Business"],
  ["tourism_events", "Tourism & Events"],
];

const date = new Intl.DateTimeFormat("en-ZA", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Johannesburg",
});

/** Quote a CSV cell and neutralise spreadsheet formulas (=, +, -, @). */
function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** The report as CSV rows: one measure per row, counts only. */
function reportCsv(report: FoundationOrganisationReport): string {
  const rows: unknown[][] = [
    ["Measure", "Count"],
    ["Live tagged posts", report.live_posts],
    ...SECTIONS.map(([key, name]) => [`Live tagged posts: ${name}`, report.by_section[key]]),
    ...report.by_province.map((row) => [
      `Live tagged posts: province ${row.province?.toUpperCase() ?? "unknown"}`,
      row.posts,
    ]),
    ["Linked businesses", report.businesses],
    ["ID reviewed", report.id_reviewed],
    ["CIPC registered", report.cipc_registered],
    ["Places", report.places.capacity],
    ["Places used", report.places.used],
    ["Places waiting", report.places.waiting],
    ["Views", report.views],
    ["Enquiries", report.enquiries],
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Report version 1 (the Performance tab): counts only, no personal data. */
export function PerformanceReport({
  organisationId,
  report,
}: {
  organisationId: string;
  report: FoundationOrganisationReport;
}) {
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setError(null);
    try {
      // The latest counts, read again for the file.
      const res = await fetch(`/api/foundation/organisations/manage/${organisationId}/report`);
      if (!res.ok) throw new Error("report");
      const latest = (await res.json()) as FoundationOrganisationReport;
      const url = URL.createObjectURL(new Blob([reportCsv(latest)], { type: "text/csv" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `report-${latest.generated_at.slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("The report could not be downloaded. Please try again.");
    }
  }

  const tiles: ReadonlyArray<[string, number]> = [
    ["Live tagged posts", report.live_posts],
    ["Linked businesses", report.businesses],
    ["ID reviewed", report.id_reviewed],
    ["CIPC registered", report.cipc_registered],
    ["Places used", report.places.used],
    ["Places waiting", report.places.waiting],
    ["Views", report.views],
    ["Enquiries", report.enquiries],
  ];
  return (
    <article
      className="space-y-5 rounded-xl border bg-card p-4 sm:p-6"
      aria-labelledby="report-title"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="report-title" className="font-display text-xl font-semibold">
            {report.organisation_name}
          </h2>
          <p className="text-sm text-muted-foreground">
            {date.format(new Date(report.generated_at))} SAST
          </p>
        </div>
        <button
          type="button"
          onClick={download}
          className="inline-flex min-h-11 items-center gap-2 rounded-md border px-3 text-sm font-medium"
        >
          <Download aria-hidden="true" className="h-4 w-4" />
          Download CSV
        </button>
      </header>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(([name, value]) => (
          <div key={name} className="rounded-lg border p-3">
            <dt className="text-xs text-muted-foreground">{name}</dt>
            <dd className="font-display text-2xl font-semibold tabular-nums">
              {value.toLocaleString("en-ZA")}
            </dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-4 sm:grid-cols-2">
        <section>
          <h3 className="text-sm font-semibold">Live tagged posts by section</h3>
          <dl className="mt-2 space-y-1 text-sm">
            {SECTIONS.map(([key, name]) => (
              <div key={key} className="flex justify-between gap-2 border-b py-1">
                <dt className="text-muted-foreground">{name}</dt>
                <dd className="tabular-nums">{report.by_section[key]}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section>
          <h3 className="text-sm font-semibold">Live tagged posts by province</h3>
          <dl className="mt-2 space-y-1 text-sm">
            {report.by_province.map((row) => (
              <div
                key={row.province ?? "none"}
                className="flex justify-between gap-2 border-b py-1"
              >
                <dt className="text-muted-foreground">
                  {row.province?.toUpperCase() ?? "Unknown"}
                </dt>
                <dd className="tabular-nums">{row.posts}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
      <p className="text-xs text-muted-foreground">
        Totals only. Views and enquiries are all-time counts of the live posts that show your tag.
      </p>
    </article>
  );
}
