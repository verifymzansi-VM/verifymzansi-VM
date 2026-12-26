"use client";
import { DocumentPreview } from "./document-preview";

import { fetchStaffEvidence } from "@/lib/auth/staff-evidence-fetch";

import { useState, useEffect, useCallback, useEffectEvent } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Loader2, Eye, FileText, ImageIcon, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ensureCsrfTokenReady, withCsrfHeaders } from "@/lib/utils/csrf-client";
import { formatDate } from "@/lib/utils/format";
import {
  formatEvidenceBytes,
  nativeEvidenceBody,
  inspectedEvidenceArtifact,
  type NativeEvidenceFields,
} from "@/lib/admin/native-evidence-presentation";

interface Artifact extends NativeEvidenceFields {
  id: string;
  step_type: string;
  artifact_kind: string;
  r2_key: string | null;
  content_type: string;
  file_size_bytes: number | null;
  status: string;
  created_at: string;
  purge_after: string | null;
  sha256: string | null;
}

async function fetchEvidenceBlob(
  id: string,
  foundation: NativeEvidenceFields["foundation"],
  signal?: AbortSignal
): Promise<Blob> {
  if (!(await ensureCsrfTokenReady())) {
    throw new Error("Security check failed. Please refresh the page and try again.");
  }
  const res = await fetchStaffEvidence("/api/admin/verification/evidence", {
    method: "POST",
    headers: withCsrfHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(nativeEvidenceBody({ id, foundation })),
    signal,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `HTTP ${res.status}`);
  }

  return res.blob();
}

export function EvidenceViewer({
  artifact,
  onInspected,
  onPreviewReady,
  onPreviewUnavailable,
}: {
  artifact: Artifact;
  onPreviewReady?: () => void;
  onPreviewUnavailable?: () => void;
  onInspected?: (artifact: Artifact) => void;
}) {
  const [preview, setPreview] = useState<string | Blob | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inspectedArtifact, setInspectedArtifact] = useState(artifact);
  const [retryEpoch, setRetryEpoch] = useState(0);
  const reviewScope = artifact.foundation;
  // A completed download updates presentation metadata and the latest callback.
  // Only the artifact and represented lease subscribe the network effect.
  const receiveInspected = useEffectEvent((blob: Blob) => {
    const inspected = inspectedEvidenceArtifact(artifact, blob);
    setInspectedArtifact(inspected);
    onInspected?.(inspected);
  });

  const invalidatePreview = useEffectEvent(() => onPreviewUnavailable?.());

  // Fetch decrypted evidence via server proxy
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    let createdUrl: string | null = null;

    async function loadEvidence() {
      invalidatePreview();
      setLoading(true);
      setError(null);
      setPreview(null);

      try {
        const blob = await fetchEvidenceBlob(artifact.id, reviewScope, controller.signal);
        if (!cancelled) {
          receiveInspected(blob);
          const url = blob.type === "application/pdf" ? blob : URL.createObjectURL(blob);
          if (typeof url === "string") createdUrl = url;
          setPreview((prev) => {
            if (typeof prev === "string") URL.revokeObjectURL(prev);
            return url;
          });
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load evidence");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadEvidence();

    return () => {
      cancelled = true;
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
      // Revoke previous blob URL
      setPreview((prev) => {
        if (typeof prev === "string") URL.revokeObjectURL(prev);
        return null;
      });
    };
  }, [artifact.id, reviewScope, retryEpoch]);

  const isImage = inspectedArtifact.content_type.startsWith("image/");
  const isPdf = inspectedArtifact.content_type === "application/pdf";

  // Prevent right-click context menu on evidence content
  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
  }, []);

  // Revoke blob on visibility change (tab switch / screenshot attempt)
  useEffect(() => {
    function handleVisibilityChange() {
      if (document.hidden && preview) {
        invalidatePreview();
        if (typeof preview === "string") URL.revokeObjectURL(preview);
        setPreview(null);
        setError("Evidence cleared for security. Click Retry to reload.");
      }
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [preview]);

  const watermarkText = `CONFIDENTIAL — ${new Date().toISOString().slice(0, 16)}`;

  return (
    <Card className="border-border">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-sm font-medium">
            <Eye className="h-4 w-4 text-brand-blue" />
            Evidence viewer
          </CardTitle>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {isImage ? <ImageIcon className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
            <span>
              {artifact.step_type} — {artifact.artifact_kind}
            </span>
            <span>({formatEvidenceBytes(inspectedArtifact.file_size_bytes)})</span>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {loading && (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            <span className="ml-2 text-sm text-muted-foreground">
              Decrypting and loading evidence…
            </span>
          </div>
        )}

        {error && (
          <div className="flex flex-col items-center justify-center py-6">
            <AlertTriangle className="h-8 w-8 text-destructive" />
            <p className="mt-2 text-sm text-destructive">{error}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => setRetryEpoch((n) => n + 1)}
            >
              Retry
            </Button>
          </div>
        )}

        {preview && !loading && !error && (
          <div
            className="space-y-3 evidence-protected"
            onContextMenu={handleContextMenu}
            role="presentation"
          >
            {isImage && typeof preview === "string" && (
              <div className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/no-noninteractive-element-interactions -- Local blob load completion gates approval. */}
                <img
                  onLoad={onPreviewReady}
                  onError={onPreviewUnavailable}
                  src={preview}
                  alt={`Evidence: ${artifact.step_type}`}
                  className="max-h-[500px] w-full rounded-md border border-border object-contain bg-muted select-none"
                  draggable={false}
                />
                {/* Watermark overlay */}
                <div
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                  aria-hidden="true"
                >
                  <span className="select-none text-2xl font-bold tracking-widest opacity-20 text-destructive -rotate-[30deg] whitespace-nowrap [text-shadow:0_0_4px_rgba(0,0,0,0.1)]">
                    {watermarkText}
                  </span>
                </div>
              </div>
            )}

            {isPdf && (
              <div className="relative">
                <div className="flex w-full flex-col h-[500px] rounded-md border border-border">
                  {typeof preview !== "string" && (
                    <DocumentPreview
                      pdfBlob={preview}
                      label={`Evidence: ${artifact.step_type}`}
                      onOpened={onPreviewReady}
                      onPending={onPreviewUnavailable}
                      onFailure={onPreviewUnavailable}
                    />
                  )}
                </div>
                {/* Watermark overlay for PDF */}
                <div
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                  aria-hidden="true"
                >
                  <span className="select-none text-2xl font-bold tracking-widest opacity-20 text-destructive -rotate-[30deg] whitespace-nowrap [text-shadow:0_0_4px_rgba(0,0,0,0.1)]">
                    {watermarkText}
                  </span>
                </div>
              </div>
            )}

            {!isImage && !isPdf && (
              <div className="flex flex-col items-center justify-center rounded-md border border-border bg-muted py-6">
                <FileText className="h-8 w-8 text-muted-foreground" />
                <p className="mt-2 text-sm text-muted-foreground">
                  Preview not available for {artifact.content_type}
                </p>
              </div>
            )}

            {/* Print-media CSS hiding — moved to globals.css for CSP nonce compliance */}

            {/* Purge warning */}
            {artifact.purge_after && (
              <div className="flex items-center gap-2 rounded-md border border-amber-300/60 dark:border-amber-600/30 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Scheduled for purge:{" "}
                <time dateTime={artifact.purge_after}>{formatDate(artifact.purge_after)}</time>
              </div>
            )}

            {/* Security notice */}
            <p className="text-[13px] text-muted-foreground">
              This content was decrypted server-side and is displayed in-memory only. Do not
              screenshot or download evidence outside of authorised review.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
