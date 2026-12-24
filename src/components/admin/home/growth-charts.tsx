"use client";

import { useId, useState, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  axisTop,
  formatFigure,
  GROWTH_RANGES,
  pointsOf,
  shortDay,
  type GrowthRange,
  type GrowthSeries,
} from "./growth-chart-data";

/**
 * One small line graph per figure for the admin Home, with one choice of
 * period above them all. Each has a single axis, and a table with every day's
 * figure for anyone who cannot use or see the graph. Days before the first
 * record are left empty and said so, never drawn as zero.
 */
export function GrowthCharts({ series }: { series: GrowthSeries[] }) {
  const [range, setRange] = useState<GrowthRange>(28);
  return (
    <div className="space-y-4">
      <div role="group" aria-label="Period of the graphs" className="flex flex-wrap gap-2">
        {GROWTH_RANGES.map((days) => (
          <Button
            key={days}
            size="sm"
            variant={range === days ? "default" : "outline"}
            aria-pressed={range === days}
            onClick={() => setRange(days)}
          >
            {days} days
          </Button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {series.map((one) => (
          <GrowthChart key={one.key} series={one} range={range} />
        ))}
      </div>
    </div>
  );
}

const HEIGHT = 100;

function GrowthChart({ series, range }: { series: GrowthSeries; range: GrowthRange }) {
  const titleId = useId();
  const [active, setActive] = useState<number | null>(null);
  const points = pointsOf(series, range);
  const known = points.flatMap((p) => (p.value === null ? [] : [p.value]));
  const total = known.reduce((sum, value) => sum + value, 0);
  const top = axisTop(Math.max(0, ...known), series.unit === "cents" ? 10_000 : 4);
  const estimated = points.some((p) => p.estimated);
  const x = (i: number) => (i / (points.length - 1)) * 100;
  const y = (value: number) => HEIGHT - (value / top) * HEIGHT;
  const firstKnown = points.findIndex((p) => p.value !== null);
  const line = points
    .flatMap((p, i) => (p.value === null ? [] : [`${x(i)},${y(p.value)}`]))
    .join(" L");
  const show = (value: number) => formatFigure(value, series.unit);

  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    const at = Math.round(((event.clientX - box.left) / box.width) * (points.length - 1));
    setActive(Math.min(points.length - 1, Math.max(0, at)));
  };
  const picked = active === null ? null : points[active];
  const last = points[points.length - 1];
  const dot = picked?.value != null ? picked : last;
  const dotAt = dot === picked && active !== null ? active : points.length - 1;

  return (
    <section
      aria-labelledby={titleId}
      className="min-w-0 rounded-xl border bg-card p-4"
      data-growth-chart={series.key}
    >
      <h4 id={titleId} className="font-semibold">
        {series.title}
      </h4>
      <p className="text-xs text-muted-foreground">{series.meaning}</p>
      {known.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          {series.since === null ? "Nothing recorded yet." : "Nothing recorded in this period."}
        </p>
      ) : (
        <>
          <p className="mt-2">
            <span className="text-2xl font-semibold">
              {estimated && "About "}
              {show(total)}
            </span>{" "}
            <span className="text-sm text-muted-foreground">in the last {range} days</span>
          </p>
          <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-xs text-muted-foreground">
            <div
              className="flex h-28 flex-col justify-between text-right tabular-nums leading-none"
              aria-hidden="true"
            >
              <span>{show(top)}</span>
              <span>{show(top / 2)}</span>
              <span>0</span>
            </div>
            <div
              className="relative h-28 touch-pan-y"
              onPointerMove={follow}
              onPointerDown={follow}
              onPointerLeave={() => setActive(null)}
            >
              <svg
                role="img"
                aria-label={`${series.title}, last ${range} days: ${estimated ? "about " : ""}${show(total)} in total, at most ${show(Math.max(...known))} in a day. Every day is in the table below.`}
                viewBox={`0 0 100 ${HEIGHT}`}
                preserveAspectRatio="none"
                className="h-full w-full overflow-visible text-brand-green-500"
              >
                {[0, HEIGHT / 2, HEIGHT].map((at) => (
                  <line
                    key={at}
                    x1="0"
                    x2="100"
                    y1={at}
                    y2={at}
                    className="stroke-border"
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {known.length > 1 && (
                  <>
                    <path
                      d={`M${line} L100,${HEIGHT} L${x(firstKnown)},${HEIGHT} Z`}
                      fill="currentColor"
                      fillOpacity="0.1"
                    />
                    <path
                      d={`M${line}`}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </>
                )}
                {active !== null && (
                  <line
                    x1={x(active)}
                    x2={x(active)}
                    y1="0"
                    y2={HEIGHT}
                    className="stroke-muted-foreground"
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </svg>
              {dot.value !== null && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-green-500 ring-2 ring-card"
                  style={{ left: `${x(dotAt)}%`, top: `${y(dot.value)}%` }}
                />
              )}
              {picked && active !== null && (
                <p
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-popover-foreground shadow-sm"
                  style={
                    active < points.length / 2
                      ? { left: `calc(${x(active)}% + 8px)` }
                      : { right: `calc(${100 - x(active)}% + 8px)` }
                  }
                >
                  {shortDay(picked.day)}:{" "}
                  <span className="font-semibold">
                    {picked.value === null
                      ? "no record"
                      : `${picked.estimated ? "about " : ""}${show(picked.value)}`}
                  </span>
                </p>
              )}
            </div>
            <span />
            <div className="mt-1.5 flex justify-between">
              <span>{shortDay(points[0].day)}</span>
              <span>Today so far</span>
            </div>
          </div>
          {firstKnown > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              Records start on {shortDay(points[firstKnown].day)}; there is no history before that.
            </p>
          )}
          <details className="mt-2 text-sm">
            <summary className="flex min-h-11 cursor-pointer items-center text-link underline-offset-4 hover:underline">
              Show as a table<span className="sr-only">: {series.title}</span>
            </summary>
            <div
              className="max-h-64 overflow-y-auto"
              tabIndex={0}
              role="region"
              aria-label={`${series.title} by day`}
            >
              <table className="w-full">
                <thead>
                  <tr className="border-b text-left">
                    <th scope="col" className="py-1 font-medium">
                      Day
                    </th>
                    <th scope="col" className="py-1 pr-2 text-right font-medium">
                      {series.title}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {[...points].reverse().map((p) => (
                    <tr key={p.day} className="border-b last:border-0">
                      <th scope="row" className="py-1 text-left font-normal">
                        {shortDay(p.day)}
                      </th>
                      <td className="py-1 pr-2 text-right tabular-nums">
                        {p.value === null
                          ? "No record"
                          : `${p.estimated ? "about " : ""}${show(p.value)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
