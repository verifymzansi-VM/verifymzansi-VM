"use client";

import Image from "next/image";
import { Maximize2 } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * A real CoR14.3 Registration Certificate rendered from CIPC's PDF, with every
 * personal detail removed (grey bars mark where values go), marking the parts
 * we read. Shown wherever an owner chooses what to upload: compact (about
 * 384 px wide on larger screens, full width on a phone), and tap to see it
 * larger.
 */

const EXAMPLE_SRC = "/images/help/cipc-cor14-3-example.webp?v=20261020b";
const EXAMPLE_WIDTH = 1104;
const EXAMPLE_HEIGHT = 1297;
const EXAMPLE_ALT = "Example CIPC CoR14.3 Registration Certificate with personal details removed";

/** Marker positions are percentages of the example image. */
const CALLOUTS = [
  { n: 1, x: 43, y: 25.4, label: "Company name", note: "shown as your registered name" },
  { n: 2, x: 26.5, y: 11.9, label: "Registration number", note: "checked with CIPC" },
  { n: 3, x: 40.6, y: 36.6, label: "Status", note: "must say In Business" },
  { n: 4, x: 90.6, y: 44.4, label: "Registered office", note: "can become your business address" },
  {
    n: 5,
    x: 34.6,
    y: 57.2,
    label: "Directors and ID numbers",
    note: "matched to your verified ID, never stored",
  },
] as const;

function Marker({
  n,
  className,
  style,
}: {
  n: number;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <span
      aria-hidden="true"
      style={style}
      className={cn(
        "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-gold-400 text-xs font-bold leading-none text-brand-green-950 ring-2 ring-white",
        className
      )}
    >
      {n}
    </span>
  );
}

/** The example with its numbered markers, at the width of its container. */
function MarkedExample({ sizes, alt }: { sizes: string; alt: string }) {
  return (
    <div className="relative bg-white">
      <Image
        src={EXAMPLE_SRC}
        width={EXAMPLE_WIDTH}
        height={EXAMPLE_HEIGHT}
        sizes={sizes}
        alt={alt}
        className="h-auto w-full"
      />
      {CALLOUTS.map((c) => (
        <Marker
          key={c.n}
          n={c.n}
          className="absolute -translate-x-1/2 -translate-y-1/2 shadow"
          style={{ left: `${c.x}%`, top: `${c.y}%` }}
        />
      ))}
    </div>
  );
}

export function CipcDocumentGuide({ className }: { className?: string }) {
  return (
    <figure
      className={cn("w-full max-w-sm overflow-hidden rounded-xl border border-border", className)}
    >
      <Dialog>
        <DialogTrigger asChild>
          <button
            type="button"
            className="group relative block w-full cursor-zoom-in text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <MarkedExample sizes="(max-width: 420px) 100vw, 384px" alt={EXAMPLE_ALT} />
            <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-brand-green-950/80 px-2.5 py-1 text-xs font-semibold text-white">
              <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" />
              Tap to see larger
            </span>
          </button>
        </DialogTrigger>
        <DialogContent className="max-w-2xl p-3 sm:p-4">
          <DialogTitle className="pr-10 text-base">Example CIPC document</DialogTitle>
          <DialogDescription className="sr-only">
            The numbered parts are what we read.
          </DialogDescription>
          <div className="overflow-hidden rounded-lg border border-border">
            <MarkedExample sizes="(max-width: 700px) 100vw, 672px" alt="" />
          </div>
        </DialogContent>
      </Dialog>

      <figcaption className="space-y-2 border-t border-border bg-card p-3 text-sm">
        <ol className="grid gap-2">
          {CALLOUTS.map((c) => (
            <li key={c.n} className="flex items-start gap-2">
              <Marker n={c.n} className="ring-0" />
              <span>
                <span className="font-medium">{c.label}</span>{" "}
                <span className="text-muted-foreground">— {c.note}</span>
              </span>
            </li>
          ))}
        </ol>
        <p className="text-xs text-muted-foreground">
          A real CoR14.3 with personal details removed. A CIPC disclosure works too.
        </p>
      </figcaption>
    </figure>
  );
}
