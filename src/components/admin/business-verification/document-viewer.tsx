"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, FileText, Minus, Plus } from "lucide-react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "unpdf/pdfjs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { fetchStaffEvidence } from "@/lib/auth/staff-evidence-fetch";
import type { CaseDetail } from "@/lib/business-verification/admin-queries";

type DocumentFile = NonNullable<CaseDetail>["files"][number];
const labels: Record<string, string> = {
  owner_upload: "CIPC document",
  applicant_id: "Applicant ID",
  director_id: "Director ID",
  admin_copy: "Previous CIPC copy",
  visit_photo: "Visit photo",
};

function PdfPage({
  pdf,
  page,
  zoom,
  onReady,
  onError,
}: {
  pdf: PDFDocumentProxy;
  page: number;
  zoom: number;
  onReady: () => void;
  onError: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const ready = useEffectEvent(onReady);
  const fail = useEffectEvent(onError);
  useEffect(() => {
    const canvas = ref.current!;
    let cancelled = false;
    let task: RenderTask | undefined;
    async function draw() {
      const source = await pdf.getPage(page);
      if (cancelled) return;
      const { width, height } = source.getViewport({ scale: 1 });
      // Limit memory even for large scans and high-density displays.
      const scale = Math.min(
        (canvas.clientWidth * window.devicePixelRatio) / width,
        Math.sqrt(12_000_000 / (width * height)),
        8192 / Math.max(width, height)
      );
      const viewport = source.getViewport({ scale });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      task = source.render({ canvas, viewport });
      await task.promise;
      if (!cancelled) ready();
    }
    void draw().catch(() => {
      if (!cancelled) fail();
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, page, zoom]);
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={`Page ${page}`}
      className="block w-full bg-white shadow"
    />
  );
}

function Preview({
  file,
  label,
  onOpened,
}: {
  file: DocumentFile;
  label: string;
  onOpened: () => void;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [image, setImage] = useState<string>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [zoom, setZoom] = useState(100);
  const [page, setPage] = useState(1);
  const area = useRef<HTMLDivElement>(null);
  const fail = () => setError("Could not display this file. Close it and try again.");
  const ready = () => {
    setLoading(false);
    onOpened();
  };
  const loadFailed = useEffectEvent(fail);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    let task: PDFDocumentLoadingTask | undefined;
    async function load() {
      const res = await fetchStaffEvidence(`/api/admin/business-verification/files/${file.id}`, {
        cache: "no-store",
        signal,
      });
      if (!res.ok || res.headers.has("X-Quarantined")) {
        const data = await res.json().catch(() => null);
        if (!signal.aborted) setError(data?.error || "This file is unavailable.");
        return;
      }
      if (file.content_type === "application/pdf") {
        const [{ getDocument }, data] = await Promise.all([
          import("unpdf/pdfjs"),
          res.arrayBuffer(),
        ]);
        if (signal.aborted) return;
        task = getDocument({ data, useSystemFonts: true });
        const doc = await task.promise;
        if (!signal.aborted) setPdf(doc);
      } else {
        const blob = await res.blob();
        if (signal.aborted) return;
        url = URL.createObjectURL(blob);
        setImage(url);
      }
    }
    void load().catch(() => {
      if (!signal.aborted) loadFailed();
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      void task?.destroy();
    };
  }, [file.id, file.content_type]);

  function changePage(next: number) {
    setLoading(true);
    setPage(next);
    if (area.current) area.current.scrollTop = 0;
  }
  if (error)
    return (
      <p role="alert" className="p-5 text-sm text-destructive">
        {error}
      </p>
    );
  return (
    <>
      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 border-b px-2 pb-2 text-sm">
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            aria-label="Zoom out"
            disabled={zoom <= 50}
            onClick={() => setZoom(zoom - 25)}
          >
            <Minus size={18} />
          </Button>
          <span className="w-14 text-center tabular-nums" aria-live="polite">
            {zoom}%
          </span>
          <Button
            variant="outline"
            size="icon"
            aria-label="Zoom in"
            disabled={zoom >= 300}
            onClick={() => setZoom(zoom + 25)}
          >
            <Plus size={18} />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setZoom(100)}>
            Fit width
          </Button>
        </div>
        {pdf && pdf.numPages > 1 && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              aria-label="Previous page"
              disabled={page === 1}
              onClick={() => changePage(page - 1)}
            >
              <ChevronLeft size={18} />
            </Button>
            <span aria-live="polite">
              {page} of {pdf.numPages}
            </span>
            <Button
              variant="outline"
              size="icon"
              aria-label="Next page"
              disabled={page === pdf.numPages}
              onClick={() => changePage(page + 1)}
            >
              <ChevronRight size={18} />
            </Button>
          </div>
        )}
      </div>
      <div
        ref={area}
        tabIndex={0}
        aria-label={label}
        role="region"
        className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain bg-muted p-2"
      >
        {loading && (
          <p role="status" className="p-3 text-center text-sm">
            Opening…
          </p>
        )}
        <div className="mx-auto" style={{ width: zoom + "%" }}>
          {pdf && (
            <PdfPage key={page} pdf={pdf} page={page} zoom={zoom} onReady={ready} onError={fail} />
          )}
          {image && (
            // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/no-noninteractive-element-interactions -- Private blob URL with load and decode error handling.
            <img src={image} alt={label} onLoad={ready} onError={fail} className="block w-full" />
          )}
        </div>
      </div>
    </>
  );
}

export function DocumentViewer({
  file,
  opened,
  onOpened,
}: {
  file: DocumentFile;
  opened: boolean;
  onOpened: () => void;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const timeout = setTimeout(() => setOpen(false), 5 * 60 * 1000);
    return () => clearTimeout(timeout);
  }, [open]);
  const label = labels[file.kind] ?? "Attachment";
  return (
    <li className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm">
      <FileText aria-hidden size={18} className="shrink-0 text-muted-foreground" />
      <span className="font-medium">{label}</span>
      {opened && (
        <span className="inline-flex items-center text-link">
          <Check size={16} />
          <span className="sr-only">Viewed</span>
        </span>
      )}
      {file.purged_at || file.quarantined ? (
        <span className="ml-auto text-destructive">Unavailable</span>
      ) : (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button size="sm" variant="outline" className="ml-auto" aria-label={"View " + label}>
              View
            </Button>
          </DialogTrigger>
          <DialogContent
            aria-describedby={undefined}
            className="flex h-[94dvh] max-w-6xl flex-col gap-0 overflow-hidden p-0 sm:p-0"
          >
            <DialogTitle className="px-5 py-4 pr-14 text-base">{label}</DialogTitle>
            {open && <Preview file={file} label={label} onOpened={onOpened} />}
          </DialogContent>
        </Dialog>
      )}
    </li>
  );
}
