"use client";
import { DocumentPreview } from "./document-preview";
import { privateRequest } from "@/lib/verification/private-request";
import {
  asksForNewerCode,
  handleStaffEvidenceResponse,
  fetchStaffEvidence,
} from "@/lib/auth/staff-evidence-fetch";
import { unaskedRequest } from "@/lib/admin/unasked-request";

import {
  useState,
  useEffect,
  useEffectEvent,
  useCallback,
  useRef,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Loader2,
  CheckCircle,
  XCircle,
  RotateCcw,
  ImageIcon,
  FileText,
  AlertTriangle,
  ExternalLink,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import Link from "next/link";
import { getKycEvidenceErrorMessage } from "./kyc-evidence-errors";
import {
  getCachedKycArtifactBlob,
  setCachedKycArtifactBlob,
} from "@/lib/utils/kyc-artifact-blob-cache";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import {
  nativeEvidenceBody,
  inspectedEvidenceArtifact,
  confirmedIdentityDecisionFields,
  identityApprovalMessage,
  type NativeEvidenceFields,
} from "@/lib/admin/native-evidence-presentation";
import { fetchWithRetry } from "@/lib/utils/fetch-retry";
import {
  getKycZoomWidthClass,
  KYC_REVIEW_REASON_CODES,
  kycStepLabel,
} from "./kyc-review-constants";
import { OVERRIDE_REASON_CODES } from "@/lib/constants/verification";
import { formatDate } from "@/lib/utils/format";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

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

interface VerificationStep extends NativeEvidenceFields {
  id: string;
  user_id: string;
  step_type: string;
  status: string;
  created_at: string;
  updated_at?: string | null;
  account_display_name?: string | null;
  account_verification_status?: string | null;
  risk_level?: string | null;
}

interface KycPreviewLightboxProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  step: VerificationStep;
  artifact: Artifact;
  /** Whether to show the "View Full Evidence" link */
  evidenceDeskEnabled?: boolean;
  /** Called after approve/reject/resubmit so the queue refreshes */
  onDecisionComplete?: () => void;
  /** Queue approvals go through the paired viewer and its review checks. */
  onCompare?: () => void;
}

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

// A KYC document is normally small and decrypted by the server before the
// response begins. Never leave a reviewer on an indefinite loader if storage
// or the network stops responding.
export const EVIDENCE_FETCH_TIMEOUT_MS = 15_000;
const EVIDENCE_FETCH_RETRIES = 1;

function formatBytes(bytes: number | null): string {
  if (bytes === null) return "Available after loading";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export function KycPreviewLightbox({
  open,
  onOpenChange,
  step,
  artifact,
  evidenceDeskEnabled = false,
  onDecisionComplete,
  onCompare,
}: KycPreviewLightboxProps) {
  const [preview, setPreview] = useState<string | Blob | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  // Coming back to the tab loads the document again by itself: that never
  // moves the person or clears the decision they are writing.
  const returnedRef = useRef(false);
  const [visibilityReloadToken, setVisibilityReloadToken] = useState(0);
  const [zoom, setZoom] = useState(1);
  const mousePanRef = useRef<{
    element: HTMLDivElement;
    x: number;
    y: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const imageViewportRef = useRef<HTMLDivElement | null>(null);

  // Decision state
  const [deciding, setDeciding] = useState(false);
  const [decision, setDecision] = useState<"approved" | "rejected" | "needs_resubmission" | null>(
    null
  );
  const [reasonCode, setReasonCode] = useState("");
  const [reasonNote, setReasonNote] = useState("");
  const [overrideReasonCode, setOverrideReasonCode] = useState("");
  const [decisionError, setDecisionError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const displayName =
    artifact.review_subject_label || step.account_display_name || step.user_id.slice(0, 8) + "...";
  const [inspectedArtifact, setInspectedArtifact] = useState(artifact);
  const reviewScope = artifact.foundation;
  const receiveInspected = useEffectEvent((blob: Blob) =>
    setInspectedArtifact(inspectedEvidenceArtifact(artifact, blob))
  );

  const isImage = inspectedArtifact.content_type.startsWith("image/");
  const isPdf = inspectedArtifact.content_type === "application/pdf";
  const isHighRisk = artifact.review_risk_level
    ? artifact.review_risk_level === "high"
    : step.risk_level === "high" || step.risk_level === "critical";

  // A document starts with an empty decision; loading it again keeps one.
  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => {
      setDeciding(false);
      setDecision(null);
      setReasonCode("");
      setReasonNote("");
      setOverrideReasonCode("");
      setDecisionError("");
    });
  }, [open, artifact.id, artifact.step_type, reviewScope, step.user_id]);

  // Fetch decrypted blob when lightbox opens
  useEffect(() => {
    if (!open || document.hidden) return;

    let cancelled = false;
    const unasked = returnedRef.current;
    returnedRef.current = false;
    const request = unasked ? { ...privateRequest, ...unaskedRequest } : privateRequest;
    const controller = new AbortController();
    queueMicrotask(() => {
      if (cancelled) return;
      setLoading(true);
      setError(null);
      setNeedsCode(false);
      setZoom(1);
      // Start after setting loading: a cache hit completes synchronously.
      // Starting outside this microtask lets loading=true overwrite its completion.
      void loadBlob();
    });

    async function loadBlob() {
      try {
        const cachedBlob = getCachedKycArtifactBlob(artifact.id);
        if (cachedBlob) {
          if (!cancelled) {
            receiveInspected(cachedBlob);
            const cachedUrl =
              cachedBlob.type === "application/pdf" ? cachedBlob : URL.createObjectURL(cachedBlob);
            setPreview((prev) => {
              if (typeof prev === "string") URL.revokeObjectURL(prev);
              return cachedUrl;
            });
          }
          return;
        }

        const fetchEvidenceById = async (targetArtifactId: string) => {
          const res = await handleStaffEvidenceResponse(
            await fetchWithRetry(
              "/api/admin/verification/evidence",
              {
                ...request,
                method: "POST",
                headers: withCsrfHeaders({ "Content-Type": "application/json" }),
                body: JSON.stringify(
                  nativeEvidenceBody({ id: targetArtifactId, foundation: reviewScope })
                ),
                signal: controller.signal,
              },
              EVIDENCE_FETCH_RETRIES,
              EVIDENCE_FETCH_TIMEOUT_MS
            ),
            true,
            unasked
          );

          if (res.ok) {
            const blob = await res.blob();
            setCachedKycArtifactBlob(targetArtifactId, blob);
            return {
              ok: true as const,
              blob,
            };
          }

          const data = await res.json().catch(() => ({}));
          if (!cancelled) setNeedsCode(asksForNewerCode(data.code));
          return {
            ok: false as const,
            code: data.code as string | undefined,
            message: getKycEvidenceErrorMessage(data.code, data.error || `HTTP ${res.status}`),
          };
        };

        let evidenceResult = await fetchEvidenceById(artifact.id);

        if (!evidenceResult.ok && evidenceResult.code === "not_found") {
          const retryMetaRes = await handleStaffEvidenceResponse(
            await fetchWithRetry(
              "/api/admin/verification/evidence/metadata",
              {
                ...request,
                method: "POST",
                headers: withCsrfHeaders({ "Content-Type": "application/json" }),
                body: JSON.stringify({ userId: step.user_id }),
                signal: controller.signal,
              },
              EVIDENCE_FETCH_RETRIES,
              EVIDENCE_FETCH_TIMEOUT_MS
            ),
            true,
            unasked
          );

          if (retryMetaRes.ok) {
            const retryMeta = await retryMetaRes.json();
            const retryArtifacts: Artifact[] = retryMeta.artifacts || [];
            const replacement = retryArtifacts
              .filter((candidate: Artifact) => candidate.step_type === artifact.step_type)
              .sort(
                (a: Artifact, b: Artifact) =>
                  new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
              )[0];

            if (replacement && replacement.id !== artifact.id) {
              const replacementCachedBlob = getCachedKycArtifactBlob(replacement.id);
              if (replacementCachedBlob) {
                evidenceResult = {
                  ok: true as const,
                  blob: replacementCachedBlob,
                };
              } else {
                evidenceResult = await fetchEvidenceById(replacement.id);
              }
            }
          }
        }

        if (!evidenceResult.ok) {
          throw new Error(evidenceResult.message || "Failed to load document");
        }

        const blob = evidenceResult.blob;
        if (!cancelled) {
          receiveInspected(blob);
          const url = blob.type === "application/pdf" ? blob : URL.createObjectURL(blob);
          setPreview((prev) => {
            if (typeof prev === "string") URL.revokeObjectURL(prev);
            return url;
          });
        }
      } catch (err) {
        if (!cancelled && !controller.signal.aborted) {
          setError(
            err instanceof DOMException && err.name === "AbortError"
              ? "The document took too long to load. Please try again."
              : err instanceof Error
                ? err.message
                : "Failed to load document"
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, artifact.id, artifact.step_type, reviewScope, step.user_id, visibilityReloadToken]);

  // Revoke blob when lightbox closes
  useEffect(() => {
    if (!open && preview) {
      queueMicrotask(() => {
        if (typeof preview === "string") URL.revokeObjectURL(preview);
        setPreview(null);
      });
    }
  }, [open, preview]);

  // Clear the visible URL while backgrounded, then reload automatically when
  // the reviewer returns. Cached blobs make this immediate in the common case.
  useEffect(() => {
    function handleVisibility() {
      if (document.hidden && preview) {
        if (typeof preview === "string") URL.revokeObjectURL(preview);
        setPreview(null);
        setError(null);
      } else if (!document.hidden && open) {
        returnedRef.current = true;
        setVisibilityReloadToken((token) => token + 1);
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [preview, open]);

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
  }, []);

  const retryDocumentLoad = useCallback(() => {
    if (preview) {
      if (typeof preview === "string") URL.revokeObjectURL(preview);
      setPreview(null);
    }
    setError(null);
    setVisibilityReloadToken((token) => token + 1);
  }, [preview]);

  const handleZoomChange = useCallback((targetZoom: number) => {
    const boundedZoom = Math.min(3, Math.max(0.5, targetZoom));
    setZoom(boundedZoom);

    if (boundedZoom <= 1 && imageViewportRef.current) {
      imageViewportRef.current.scrollLeft = 0;
      imageViewportRef.current.scrollTop = 0;
    }
  }, []);

  const handleImageMouseDown = useCallback(
    (zoomLevel: number, e: ReactMouseEvent<HTMLDivElement>) => {
      if (zoomLevel <= 1) {
        return;
      }

      const element = e.currentTarget;
      mousePanRef.current = {
        element,
        x: e.clientX,
        y: e.clientY,
        scrollLeft: element.scrollLeft,
        scrollTop: element.scrollTop,
      };
    },
    []
  );

  const handleImageMouseMove = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    if (!mousePanRef.current) {
      return;
    }

    mousePanRef.current.element.scrollLeft =
      mousePanRef.current.scrollLeft - (e.clientX - mousePanRef.current.x);
    mousePanRef.current.element.scrollTop =
      mousePanRef.current.scrollTop - (e.clientY - mousePanRef.current.y);
  }, []);

  const handleImageMouseUp = useCallback(() => {
    mousePanRef.current = null;
  }, []);

  async function submitDecision() {
    if (!decision) return;

    if (decision !== "approved" && !reasonCode) {
      setDecisionError("Please select a reason code.");
      return;
    }

    if (decision !== "approved" && !reasonNote.trim()) {
      setDecisionError("Please write a note telling the member what to fix.");
      return;
    }

    if (decision === "approved" && isHighRisk && !overrideReasonCode) {
      setDecisionError("Override reason code is required when approving high-risk steps.");
      return;
    }

    setSubmitting(true);
    setDecisionError("");

    try {
      const res = await fetchStaffEvidence("/api/admin/verification/decide", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          stepId: step.id,
          ...(step.updated_at ? { expectedUpdatedAt: step.updated_at } : {}),
          decision,
          reasonCode: decision !== "approved" ? reasonCode : undefined,
          reasonNote: reasonNote || undefined,
          overrideReasonCode: decision === "approved" ? overrideReasonCode || undefined : undefined,
          ...confirmedIdentityDecisionFields({ ...step, ...artifact }, decision),
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to submit decision");
      }

      onOpenChange(false);
      onDecisionComplete?.();
    } catch (err) {
      setDecisionError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setSubmitting(false);
    }
  }

  const watermarkText = `CONFIDENTIAL — ${new Date().toISOString().slice(0, 16)}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-sm:max-w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto flex flex-col">
        <DialogHeader className="shrink-0">
          <div className="flex flex-col gap-3 pr-8 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <DialogTitle className="flex items-center gap-2">
                {isImage ? (
                  <ImageIcon className="h-5 w-5 text-brand-blue" />
                ) : (
                  <FileText className="h-5 w-5 text-brand-blue" />
                )}
                Document preview
              </DialogTitle>
              <DialogDescription className="flex flex-wrap items-center gap-2 mt-1 text-left">
                <span className="font-medium">{displayName}</span>
                <Badge variant="outline">{kycStepLabel(step.step_type)}</Badge>
                <span className="text-xs text-muted-foreground">
                  {formatBytes(inspectedArtifact.file_size_bytes)}
                </span>
              </DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0"
                onClick={() => handleZoomChange(zoom - 0.25)}
                title="Zoom out"
                aria-label="Zoom out"
                disabled={zoom <= 0.5}
              >
                <ZoomOut className="h-4 w-4" />
              </Button>
              <span className="text-xs text-muted-foreground w-10 text-center">
                {Math.round(zoom * 100)}%
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0"
                onClick={() => handleZoomChange(zoom + 0.25)}
                title="Zoom in"
                aria-label="Zoom in"
                disabled={zoom >= 3}
              >
                <ZoomIn className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => handleZoomChange(1)}
                title="Reset zoom"
                aria-label="Reset zoom"
                disabled={zoom === 1}
              >
                Reset
              </Button>
            </div>
          </div>
        </DialogHeader>

        {/* Document viewer area */}
        <div
          className="shrink-0 max-h-[50dvh] overflow-auto rounded-md border border-border bg-muted evidence-protected"
          onContextMenu={handleContextMenu}
          role="presentation"
        >
          {loading && (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              <span className="ml-2 text-sm text-muted-foreground">
                Decrypting and loading document…
              </span>
            </div>
          )}

          {error && (
            <div className="flex flex-col items-center justify-center py-6">
              <AlertTriangle className="h-8 w-8 text-destructive" />
              <p role="alert" className="mt-2 text-sm text-destructive">
                {error}
              </p>
              {needsCode && deciding && (
                <p className="mt-1 text-sm">Anything typed here is not kept when you go.</p>
              )}
              <Button
                variant="outline"
                size="sm"
                className="mt-3 gap-1"
                onClick={retryDocumentLoad}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {needsCode ? "Confirm to see this" : "Try again"}
              </Button>
            </div>
          )}

          {preview && !loading && !error && (
            <div className="relative">
              {isImage && typeof preview === "string" && (
                <div
                  className={`min-h-[30dvh] overflow-auto p-4 ${
                    zoom > 1 ? "cursor-grab active:cursor-grabbing" : ""
                  }`}
                  ref={imageViewportRef}
                  onMouseDown={(e) => handleImageMouseDown(zoom, e)}
                  onMouseMove={handleImageMouseMove}
                  onMouseUp={handleImageMouseUp}
                  onMouseLeave={handleImageMouseUp}
                >
                  <div className="flex h-full min-h-[30dvh] items-center justify-center">
                    <div className={`shrink-0 ${getKycZoomWidthClass(zoom)}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={preview}
                        alt={`Evidence: ${kycStepLabel(step.step_type)}`}
                        className="h-auto w-full max-w-none rounded object-contain select-none pointer-events-none"
                        draggable={false}
                      />
                    </div>
                  </div>
                </div>
              )}

              {isPdf && (
                <div className="flex w-full flex-col h-[60vh]">
                  {typeof preview !== "string" && (
                    <DocumentPreview
                      pdfBlob={preview}
                      label={`Evidence: ${kycStepLabel(step.step_type)}`}
                    />
                  )}
                </div>
              )}

              {!isImage && !isPdf && (
                <div className="flex flex-col items-center justify-center py-6">
                  <FileText className="h-8 w-8 text-muted-foreground" />
                  <p className="mt-2 text-sm text-muted-foreground">
                    Preview not available for {artifact.content_type}
                  </p>
                </div>
              )}

              {/* Watermark overlay */}
              <div
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
                aria-hidden="true"
              >
                <span className="select-none text-3xl font-bold tracking-widest opacity-15 text-destructive -rotate-[30deg] whitespace-nowrap [text-shadow:0_0_4px_rgba(0,0,0,0.1)]">
                  {watermarkText}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Purge warning */}
        {artifact.purge_after && (
          <div className="flex items-center gap-2 rounded-md border border-amber-300/60 dark:border-amber-600/30 bg-amber-50 dark:bg-amber-950/30 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            Scheduled for purge:{" "}
            <time dateTime={artifact.purge_after}>{formatDate(artifact.purge_after)}</time>
          </div>
        )}

        {/* Decision area (inline in lightbox) */}
        {!deciding ? (
          <DialogFooter className="flex-wrap gap-2">
            {evidenceDeskEnabled && (
              <Button asChild variant="outline" size="sm" className="gap-1">
                <Link href="/admin/verification/evidence">
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open in evidence desk
                </Link>
              </Button>
            )}
            <div className="flex-1" />
            <Button
              size="sm"
              variant="ghost"
              className="text-green-600 hover:text-green-700 hover:bg-green-50 dark:hover:bg-green-950"
              onClick={() => {
                if (onCompare) {
                  onCompare();
                  return;
                }
                setDeciding(true);
                setDecision("approved");
              }}
            >
              <CheckCircle className="h-4 w-4 mr-1" />
              {onCompare ? "Compare ID and selfie" : "Approve"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:bg-destructive/10"
              onClick={() => {
                setDeciding(true);
                setDecision("rejected");
              }}
            >
              <XCircle className="h-4 w-4 mr-1" />
              Reject
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950"
              onClick={() => {
                setDeciding(true);
                setDecision("needs_resubmission");
              }}
            >
              <RotateCcw className="h-4 w-4 mr-1" />
              Resubmit
            </Button>
          </DialogFooter>
        ) : (
          <div className="shrink-0 space-y-3 border-t pt-3">
            <div className="flex items-center gap-2">
              <Badge
                variant={decision === "approved" ? "default" : "destructive"}
                className="text-xs"
              >
                {decision === "approved"
                  ? "Approve"
                  : decision === "rejected"
                    ? "Reject"
                    : "Request resubmission"}
              </Badge>
              <span className="text-xs text-muted-foreground">
                {kycStepLabel(step.step_type)} for {displayName || step.user_id.slice(0, 8) + "..."}
              </span>
            </div>

            {decision === "approved" ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  {identityApprovalMessage({ ...step, ...artifact })}
                </p>
                {isHighRisk && (
                  <div className="space-y-2">
                    <p className="text-sm text-amber-700 dark:text-amber-300">
                      This step has {step.risk_level} risk. An override reason is required to
                      approve.
                    </p>
                    <Label htmlFor="lb-override-reason-code" className="text-sm font-medium">
                      Override reason <span className="text-destructive">*</span>
                    </Label>
                    <select
                      id="lb-override-reason-code"
                      value={overrideReasonCode}
                      onChange={(e) => {
                        setOverrideReasonCode(e.target.value);
                        setDecisionError("");
                      }}
                      className="w-full rounded-md border border-input bg-muted px-3 py-2 text-base sm:text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring"
                    >
                      <option value="">Select override reason…</option>
                      {OVERRIDE_REASON_CODES.map((code) => (
                        <option key={code} value={code}>
                          {code.replace(/_/g, " ")}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <Label htmlFor="lb-reason-code" className="text-xs font-medium">
                    Reason code <span className="text-destructive">*</span>
                  </Label>
                  <select
                    id="lb-reason-code"
                    title="Reason code"
                    value={reasonCode}
                    onChange={(e) => setReasonCode(e.target.value)}
                    className="mt-1 w-full rounded-md border border-input bg-muted px-3 py-1.5 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    <option value="">Select a reason...</option>
                    {KYC_REVIEW_REASON_CODES.map((rc) => (
                      <option key={rc.value} value={rc.value}>
                        {rc.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="lb-reason-note" className="text-xs font-medium">
                    Note to the member <span className="text-destructive">*</span>
                  </Label>
                  <Textarea
                    id="lb-reason-note"
                    value={reasonNote}
                    onChange={(e) => setReasonNote(e.target.value)}
                    placeholder="Required: what the member needs to fix..."
                    rows={2}
                    className="mt-1"
                  />
                </div>
              </div>
            )}

            {decisionError && (
              <p role="alert" className="text-sm text-destructive">
                {decisionError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setDeciding(false);
                  setDecision(null);
                  setReasonCode("");
                  setReasonNote("");
                  setOverrideReasonCode("");
                  setDecisionError("");
                }}
                disabled={submitting}
              >
                Back
              </Button>
              <Button
                size="sm"
                variant={decision === "approved" ? "default" : "destructive"}
                onClick={submitDecision}
                disabled={submitting}
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}
                {decision === "approved"
                  ? "Confirm approval"
                  : decision === "rejected"
                    ? "Confirm rejection"
                    : "Request resubmission"}
              </Button>
            </div>
          </div>
        )}

        {/* Security / print protection */}
        <p className="text-[13px] text-muted-foreground">
          Decrypted server-side, displayed in-memory only. Do not screenshot or download.
        </p>
        {/* Print protection — moved to globals.css for CSP nonce compliance */}
      </DialogContent>
    </Dialog>
  );
}
