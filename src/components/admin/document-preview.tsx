"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "unpdf/pdfjs";
import { Button } from "@/components/ui/button";
import { fetchStaffEvidence } from "@/lib/auth/staff-evidence-fetch";

function PdfPage({
  pdf,
  page,
  onPending,
  onReady,
  onError,
}: {
  pdf: PDFDocumentProxy;
  page: number;
  onPending?: () => void;
  onReady: () => void;
  onError: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pending = useEffectEvent(() => onPending?.());
  const ready = useEffectEvent(onReady);
  const fail = useEffectEvent(onError);
  useEffect(() => {
    const canvas = ref.current!;
    let generation = 0;
    let lastWidth = 0;
    let task: RenderTask | undefined;
    async function draw(renderId: number, displayWidth: number) {
      const source = await pdf.getPage(page);
      if (renderId !== generation) return;
      const { width, height } = source.getViewport({ scale: 1 });
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
        throw new Error("Invalid page dimensions");
      // Limit memory even for large scans and high-density displays.
      const scale = Math.min(
        (displayWidth * window.devicePixelRatio) / width,
        Math.sqrt(12_000_000 / (width * height)),
        8192 / Math.max(width, height)
      );
      const viewport = source.getViewport({ scale });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      task = source.render({ canvas, viewport });
      await task.promise;
      if (renderId !== generation) return;
      // PDF.js can resolve a failed scan decoder to a null object and finish
      // painting the rest of the page. Never accept that partial preview.
      for (const objects of [source.objs, source.commonObjs]) {
        for (const [, value] of objects) {
          if (value === null) throw new Error("Incomplete page");
        }
      }
      if (!canvas.clientWidth) {
        lastWidth = 0;
        return;
      }
      ready();
    }
    function measure() {
      const width = canvas.clientWidth;
      // The comparison layout can hide a document while it is opening.
      if (!width || width === lastWidth) return;
      if (lastWidth) pending();
      lastWidth = width;
      const renderId = ++generation;
      task?.cancel();
      void draw(renderId, width).catch(() => {
        if (renderId === generation) fail();
      });
    }
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    measure();
    return () => {
      generation++;
      observer.disconnect();
      task?.cancel();
    };
  }, [pdf, page]);
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={`Page ${page}`}
      className="block w-full bg-white shadow"
    />
  );
}

export function DocumentPreview({
  file,
  pdfBlob,
  label,
  onOpened,
  onPending,
  onFailure,
}: {
  label: string;
  onOpened?: () => void;
  onPending?: () => void;
  onFailure?: () => void;
} & (
  | { file: { id: string; content_type: string | null }; pdfBlob?: never }
  | { pdfBlob: Blob; file?: never }
)) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [image, setImage] = useState<string>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [zoom, setZoom] = useState(100);
  const [page, setPage] = useState(1);
  const displayed = useRef(new Set<number>());
  const [pageCount, setPageCount] = useState(0);
  const area = useRef<HTMLDivElement>(null);
  const fail = () => {
    setError("Could not display this file. Close it and try again.");
    onFailure?.();
  };
  const ready = () => {
    setLoading(false);
    if (pdf) {
      displayed.current.add(page);
      setPageCount(displayed.current.size);
      if (displayed.current.size !== pdf.numPages) return;
    }
    onOpened?.();
  };
  const loadFailed = useEffectEvent(fail);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    let task: PDFDocumentLoadingTask | undefined;
    async function load() {
      // A KYC caller supplies the already authorised bytes. Only business
      // files need a request here, using the existing staff evidence checks.
      const res =
        pdfBlob ??
        (await fetchStaffEvidence(`/api/admin/business-verification/files/${file.id}`, {
          cache: "no-store",
          signal,
        }));
      if ("headers" in res && (!res.ok || res.headers.has("X-Quarantined"))) {
        const data = await res.json().catch(() => null);
        if (!signal.aborted) setError(data?.error || "This file is unavailable.");
        return;
      }
      if (!("headers" in res) || file?.content_type === "application/pdf") {
        const [{ getDocument }, data] = await Promise.all([
          import("unpdf/pdfjs"),
          res.arrayBuffer(),
        ]);
        if (signal.aborted) return;
        task = getDocument({
          data,
          useSystemFonts: true,
          stopAtErrors: true,
          maxImageSize: 24_000_000,
        });
        const doc = await task.promise;
        if (!signal.aborted) {
          displayed.current.clear();
          setPageCount(0);
          setPdf(doc);
        }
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
  }, [file?.id, file?.content_type, pdfBlob]);

  function changeZoom(next: number) {
    if (next === zoom) return;
    if (pdf) onPending?.();
    setZoom(next);
  }
  function changePage(next: number) {
    onPending?.();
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
            type="button"
            variant="outline"
            size="icon"
            aria-label="Zoom out"
            disabled={zoom <= 50}
            onClick={() => changeZoom(zoom - 25)}
          >
            <Minus size={18} />
          </Button>
          <span className="w-14 text-center tabular-nums" aria-live="polite">
            {zoom}%
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Zoom in"
            disabled={zoom >= 300}
            onClick={() => changeZoom(zoom + 25)}
          >
            <Plus size={18} />
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => changeZoom(100)}>
            Fit width
          </Button>
        </div>
        {pdf && pdf.numPages > 1 && (
          <div className="flex items-center gap-2">
            <Button
              type="button"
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
              type="button"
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
      {onOpened && pdf && pdf.numPages > 1 && pageCount < pdf.numPages && (
        <p className="px-2 py-1 text-center text-sm" aria-live="polite">
          Review all pages before approval. {pageCount} of {pdf.numPages} displayed.
        </p>
      )}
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
            <PdfPage
              key={`${page}-${zoom}`}
              pdf={pdf}
              page={page}
              onPending={onPending}
              onReady={ready}
              onError={fail}
            />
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
