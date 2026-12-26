"use client";
import { DocumentPreview } from "./document-preview";

import { nativeIdentityScopeSchema } from "@/lib/admin/native-identity-review";
import { fetchStaffEvidence } from "@/lib/auth/staff-evidence-fetch";

import { BrandShield as ShieldCheck } from "@/components/shared/brand-shield";
import Image from "next/image";
import {
  useState,
  useEffect,
  useRef,
  useCallback,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Loader2,
  FileText,
  AlertTriangle,
  RefreshCw,
  X,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  ScanFace,
} from "lucide-react";
import { getKycEvidenceErrorMessage } from "./kyc-evidence-errors";
import {
  IdentityCheckPanel,
  IdentityCheckUnavailable,
  type CaseIdentityCheck,
} from "./identity-check-panel";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { getKycZoomWidthClass } from "./kyc-review-constants";
import { LIVENESS_THRESHOLD } from "@/lib/constants/verification";
import { formatDateTime } from "@/lib/utils/format";
import {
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

interface RiskSignal {
  id: string;
  artifact_id: string | null;
  signal_code: string;
  severity: string;
  value_json: Record<string, unknown>;
  created_at: string;
}

interface ProviderResult {
  id: string;
  artifact_id: string;
  provider_name: string;
  provider_status: string;
  face_match_score: number | null;
  liveness_score: number | null;
  doc_auth_score: number | null;
}

const SIGNAL_SEVERITY_CLASSES: Record<string, string> = {
  block: "border-red-300 bg-red-50 text-destructive dark:border-red-800 dark:bg-red-950/40",
  warn: "border-meaning-warn/40 bg-meaning-warn/10 text-foreground",
  info: "border-border bg-muted text-foreground dark:bg-muted",
};

/** Human-friendly labels for the signal codes an admin is likely to see here. */
const SIGNAL_LABELS: Record<string, string> = {
  browser_liveness_claimed: "Browser liveness challenge completed (not an attestation)",
  selfie_not_camera_captured: "Selfie uploaded as a file (not live camera)",
  liveness_not_verified: "Liveness challenge not completed",
  duplicate_sha256: "Exact duplicate of another account's image",
  near_duplicate_phash: "Near-duplicate of another account's image",
  software_edited: "Image edited with photo software",
  no_camera_exif: "No camera EXIF data",
  stale_photo: "Photo is older than 24 hours",
  blurry_image: "Image is blurry",
  low_liveness_score: "Low liveness score",
  low_face_match_score: "Selfie does not match ID photo",
  id_number_reuse: "ID number already linked to another account",
  velocity_resubmit: "Unusually many uploads in 24h",
  rapid_step_completion: "Steps completed suspiciously fast",
  velocity_check_error: "Upload frequency check unavailable — investigate before approving",
  manual_only_location: "Location requires manual review",
};

interface DocumentViewerProps {
  isOpen: boolean;
  userId: string;
  displayName: string;
  onClose: () => void;
  onApprove?: () => void;
  onReject?: () => void;
  onResubmit?: () => void;
  disableActions?: boolean;
  isLoading?: boolean;
  onReviewStep?: (
    stepType: "id_doc" | "selfie",
    decision: "approved" | "rejected" | "needs_resubmission",
    review?: NativeEvidenceFields & { artifactId: string }
  ) => void;
  reviewableSteps?: string[];
}

/**
 * Enhanced KYC document comparison viewer
 * Shows ID and Selfie side-by-side for easy comparison
 */
export function KycComparisonViewer(props: DocumentViewerProps) {
  // A case change must unmount every preview and confirmation before rendering another.
  return props.isOpen ? <ComparisonSession key={props.userId} {...props} /> : null;
}

function ComparisonSession({
  isOpen,
  userId,
  displayName,
  onClose,
  onApprove,
  onReject,
  onResubmit,
  disableActions = false,
  isLoading = false,
  onReviewStep,
  reviewableSteps = [],
}: DocumentViewerProps) {
  const [loaded, setLoaded] = useState<Record<string, boolean>>({});
  const [linked, setLinked] = useState(false);
  const [viewMode, setViewMode] = useState("compare");
  const [reviewChecks, setReviewChecks] = useState<string[]>([]);
  const [reviewSubjectLabel, setReviewSubjectLabel] = useState(displayName);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [previews, setPreviews] = useState<Record<string, string | Blob>>({});
  const [artifactErrors, setArtifactErrors] = useState<Record<string, string>>({});
  const [riskSignals, setRiskSignals] = useState<RiskSignal[]>([]);
  const [providerResults, setProviderResults] = useState<ProviderResult[]>([]);
  const [identityCheck, setIdentityCheck] = useState<CaseIdentityCheck | null>(null);
  const [identityCheckUnavailable, setIdentityCheckUnavailable] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const [panelZoom, setPanelZoom] = useState<Record<string, number>>({
    id_doc: 1,
    selfie: 1,
  });
  const mousePanRef = useRef<{
    element: HTMLDivElement;
    x: number;
    y: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const panelViewportRef = useRef<Record<string, HTMLDivElement | null>>({
    id_doc: null,
    selfie: null,
  });

  useEffect(() => {
    const hide = () => {
      if (document.hidden) onClose();
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", onClose);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", onClose);
    };
  }, [onClose]);

  // Fetch metadata and load artifacts
  useEffect(() => {
    if (!isOpen || !userId) return;

    let cancelled = false;
    const controller = new AbortController();
    const createdUrls: string[] = [];
    const makeObjectUrl = (blob: Blob) => {
      if (cancelled || document.hidden) return null;
      const url = blob.type === "application/pdf" ? blob : URL.createObjectURL(blob);
      if (typeof url === "string") createdUrls.push(url);
      return url;
    };

    async function loadArtifacts() {
      setLoading(true);
      setError(null);
      setArtifacts([]);
      setPreviews({});
      setArtifactErrors({});
      setRiskSignals([]);
      setProviderResults([]);
      setIdentityCheck(null);
      setIdentityCheckUnavailable(false);
      setPanelZoom({ id_doc: 1, selfie: 1 });
      setReviewChecks([]);
      setLoaded({});
      setLinked(false);
      setReviewSubjectLabel(displayName);
      setViewMode("compare");

      try {
        const metaRes = await fetchStaffEvidence(`/api/admin/verification/evidence/metadata`, {
          method: "POST",
          signal: controller.signal,
          headers: withCsrfHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ userId }),
        });

        if (cancelled) return;
        if (!metaRes.ok) {
          const data = await metaRes.json().catch(() => ({}));
          if (data?.code === "not_found" || data?.code === "not_linked") {
            setError("No ID document or selfie uploaded yet");
            return;
          }
          const errorMsg = getKycEvidenceErrorMessage(
            data?.code,
            data?.error || `Metadata error: ${metaRes.status}`
          );
          throw new Error(errorMsg);
        }

        const meta = await metaRes.json();
        if (cancelled) return;
        const scope = nativeIdentityScopeSchema.safeParse(meta.foundation);
        const sorted: Artifact[] = Array.isArray(meta.artifacts) ? meta.artifacts : [];
        // Only display the pair represented by this one metadata response.
        // A changed submission must reload both previews and the review checklist.
        if (
          sorted.length !== 2 ||
          !scope.success ||
          !sorted.some((a) => a.step_type === "id_doc" && a.artifact_kind === "id_front") ||
          !sorted.some((a) => a.step_type === "selfie" && a.artifact_kind === "selfie") ||
          sorted[0].id === sorted[1].id ||
          sorted.some((a) => {
            const item = nativeIdentityScopeSchema.safeParse(a.foundation);
            return (
              !item.success ||
              JSON.stringify(item.data) !== JSON.stringify(scope.data) ||
              a.review_subject_label !== meta.review_subject_label
            );
          })
        ) {
          throw new Error("Reload the claimed evidence before deciding it.");
        }
        setReviewSubjectLabel(
          typeof meta.review_subject_label === "string" ? meta.review_subject_label : displayName
        );

        // Capture risk signals + provider results so the admin can see fraud /
        // liveness signals (e.g. selfie_not_camera_captured, liveness_not_verified)
        // alongside the images instead of judging the photos blind.
        const loadedSignals: RiskSignal[] = Array.isArray(meta.riskSignals) ? meta.riskSignals : [];
        const loadedProviderResults: ProviderResult[] = Array.isArray(meta.providerResults)
          ? meta.providerResults
          : [];

        setRiskSignals(loadedSignals);
        setProviderResults(loadedProviderResults);
        setIdentityCheck(
          meta.identityCheck && typeof meta.identityCheck === "object" ? meta.identityCheck : null
        );
        setIdentityCheckUnavailable(meta.identityCheckUnavailable === true);

        const urls: Record<string, string | Blob> = {};
        const errors: Record<string, string> = {};
        const inspected = await Promise.all(
          sorted.map(async (artifact) => {
            try {
              const response = await fetchStaffEvidence("/api/admin/verification/evidence", {
                method: "POST",
                signal: controller.signal,
                headers: withCsrfHeaders({ "Content-Type": "application/json" }),
                body: JSON.stringify(nativeEvidenceBody(artifact)),
              });
              if (!response.ok) {
                const data = await response.json().catch(() => null);
                throw new Error(
                  getKycEvidenceErrorMessage(data?.code, data?.error || "Failed to load document")
                );
              }
              if (
                response.headers.get("X-VerifyMzansi-Actor") !==
                metaRes.headers.get("X-VerifyMzansi-Actor")
              )
                throw new Error("Staff account changed. Reload this page before viewing evidence.");
              const blob = await response.blob();
              const result = inspectedEvidenceArtifact(artifact, blob);
              const url = makeObjectUrl(blob);
              if (url) urls[artifact.id] = url;
              return result;
            } catch (e) {
              errors[artifact.id] = e instanceof Error ? e.message : "Failed to load document";
              return artifact;
            }
          })
        );
        if (cancelled) return;
        setArtifacts(inspected);
        setPreviews(urls);
        setArtifactErrors(errors);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load documents");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadArtifacts();

    return () => {
      cancelled = true;
      controller.abort();
      // Cleanup blob URLs
      createdUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [isOpen, userId, retryToken, displayName]);

  function reviewArtifact(
    artifact: Artifact,
    nextDecision: "approved" | "rejected" | "needs_resubmission"
  ) {
    if (artifact.step_type !== "id_doc" && artifact.step_type !== "selfie") return;
    if (!artifact.foundation) {
      setArtifactErrors((previous) => ({
        ...previous,
        [artifact.id]: "Reload the claimed evidence before deciding it.",
      }));
      return;
    }
    onReviewStep?.(artifact.step_type, nextDecision, {
      artifactId: artifact.id,
      foundation: artifact.foundation,
      review_subject_label: artifact.review_subject_label,
      review_risk_score: artifact.review_risk_score,
      review_risk_level: artifact.review_risk_level,
    });
  }
  const reviewCheckLabels = [
    "The ID number and legal name match the submitted details shown above, and the South African document is clear.",
    "The selfie and ID portrait appear to show the same person.",
    "I reviewed the liveness status and risk signals; the evidence is sufficient.",
  ];

  const idArtifact = artifacts.find((artifact) => artifact.step_type === "id_doc") ?? null;
  const selfieArtifact = artifacts.find((artifact) => artifact.step_type === "selfie") ?? null;
  const comparisonArtifacts = [idArtifact, selfieArtifact].filter(
    (artifact): artifact is Artifact => Boolean(artifact)
  );

  // Signals attached to the selfie artifact drive the liveness verdict banner.
  const selfieSignals = selfieArtifact
    ? riskSignals.filter((s) => !s.artifact_id || s.artifact_id === selfieArtifact.id)
    : [];
  const selfieProvider = selfieArtifact
    ? (providerResults.find((p) => p.artifact_id === selfieArtifact.id) ?? null)
    : null;

  const hasSignal = (code: string) => selfieSignals.some((s) => s.signal_code === code);

  // Derive a single, easy-to-scan liveness verdict for the selfie.
  // IMPORTANT: the default (no signals, no provider score) must be "unknown",
  // not "ok" — selfies uploaded before the liveness feature existed have no
  // signals at all, so defaulting to green would falsely reassure the admin.
  type LivenessVerdict = {
    tone: "ok" | "warn" | "bad" | "unknown";
    label: string;
    detail: string;
  };
  const livenessVerdict: LivenessVerdict | null = selfieArtifact
    ? (() => {
        if (hasSignal("selfie_not_camera_captured")) {
          return {
            tone: "bad",
            label: "Uploaded file",
            detail:
              "This selfie was uploaded as a file, not captured live on camera. It cannot be trusted as proof of liveness — inspect carefully.",
          };
        }
        if (hasSignal("liveness_not_verified")) {
          return {
            tone: "warn",
            label: "Liveness not verified",
            detail:
              "The live-camera challenge was not completed. A still photo cannot establish liveness. Request a new live capture if the evidence is insufficient.",
          };
        }
        if (
          hasSignal("low_liveness_score") ||
          (typeof selfieProvider?.liveness_score === "number" &&
            selfieProvider.liveness_score < LIVENESS_THRESHOLD)
        ) {
          return {
            tone: "bad",
            label: "Low liveness score",
            detail:
              "The identity provider reported weak liveness. Do not approve based on the selfie alone; compare it closely with the ID document.",
          };
        }
        if (hasSignal("browser_liveness_claimed")) {
          return {
            tone: "warn",
            label: "Browser liveness check completed",
            detail:
              "The browser reports that the user completed the challenge. This is review context, not a server-verified proof, so a human decision is required.",
          };
        }
        if (selfieProvider && typeof selfieProvider.liveness_score === "number") {
          return {
            tone: "ok",
            label: `Liveness ${selfieProvider.liveness_score}/100`,
            detail:
              "Provider liveness score. Compare the selfie with the ID document before deciding.",
          };
        }
        // No negative signal, but also no positive proof of liveness (e.g. a
        // selfie uploaded before this check existed). Stay neutral.
        return {
          tone: "unknown",
          label: "Liveness unknown",
          detail:
            "No liveness data is on record for this selfie (it may predate the liveness check). Verify the face manually against the ID.",
        };
      })()
    : null;

  const getStepLabel = (type: string) => {
    const labels: Record<string, string> = {
      id_doc: "ID document",
      selfie: "Selfie",
    };
    return labels[type] || type;
  };

  const previewsReady =
    comparisonArtifacts.length === 2 &&
    comparisonArtifacts.every((a) => previews[a.id] && loaded[a.id] && !artifactErrors[a.id]);

  function setPanelZoomLevel(
    stepType: string,
    targetZoom: number,
    point?: { x: number; y: number }
  ) {
    const zoom = Math.min(3, Math.max(0.5, targetZoom));
    const targets = linked ? ["id_doc", "selfie"] : [stepType];
    const next = { ...panelZoom };
    for (const id of targets) {
      next[id] = zoom;
      const viewport = panelViewportRef.current[id];
      if (!viewport) continue;
      const x =
        (viewport.scrollLeft + (id === stepType && point ? point.x : viewport.clientWidth / 2)) /
        viewport.scrollWidth;
      const y =
        (viewport.scrollTop + (id === stepType && point ? point.y : viewport.clientHeight / 2)) /
        viewport.scrollHeight;
      requestAnimationFrame(() => {
        viewport.scrollLeft = zoom <= 1 ? 0 : x * viewport.scrollWidth - viewport.clientWidth / 2;
        viewport.scrollTop = zoom <= 1 ? 0 : y * viewport.scrollHeight - viewport.clientHeight / 2;
      });
    }
    setPanelZoom(next);
  }

  const handlePanelMouseDown = useCallback(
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

  const handlePanelMouseMove = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    if (!mousePanRef.current) {
      return;
    }

    const current = mousePanRef.current;
    current.element.scrollLeft = current.scrollLeft - (e.clientX - current.x);
    current.element.scrollTop = current.scrollTop - (e.clientY - current.y);
  }, []);

  const handlePanelMouseUp = useCallback(() => {
    mousePanRef.current = null;
  }, []);

  const renderArtifactPanel = (artifact: Artifact | null) => {
    if (!artifact) {
      return (
        <Card className="border-dashed">
          <CardContent className="flex min-h-[24rem] flex-col items-center justify-center gap-3 p-6 text-center">
            <FileText className="h-10 w-10 text-muted-foreground" />
            <div>
              <p className="text-sm font-medium text-foreground">Document missing</p>
              <p className="text-sm text-muted-foreground">
                The user has not uploaded this document yet.
              </p>
            </div>
          </CardContent>
        </Card>
      );
    }

    const preview = previews[artifact.id];
    const artifactError = artifactErrors[artifact.id];
    const zoomLevel = panelZoom[artifact.step_type] ?? 1;
    const canZoom = artifact.content_type?.startsWith("image") && typeof preview === "string";
    const markReady = () => setLoaded((prev) => ({ ...prev, [artifact.id]: true }));
    const failedPreview = () => {
      setReviewChecks([]);
      setArtifactErrors((prev) => ({
        ...prev,
        [artifact.id]: "This file could not be displayed.",
      }));
    };

    return (
      <Card className="h-full min-w-0 overflow-hidden">
        <CardHeader className="p-2 pb-1 sm:p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <CardTitle className="text-base">{getStepLabel(artifact.step_type)}</CardTitle>
              <p className="sr-only mt-1 text-xs text-muted-foreground sm:not-sr-only">
                Uploaded {formatDateTime(artifact.created_at)}
              </p>
            </div>
            <div className="flex w-full items-center justify-between gap-1 sm:w-auto">
              <Badge variant="secondary" className="hidden shrink-0 sm:inline-flex">
                {artifact.file_size_bytes === null
                  ? "Size available after loading"
                  : `${(artifact.file_size_bytes / 1024).toFixed(1)} KB`}
              </Badge>
              <Button
                variant="ghost"
                size="icon"
                className="h-10 w-10 min-w-0 flex-1 sm:flex-none"
                onClick={() => setPanelZoomLevel(artifact.step_type, zoomLevel - 0.25)}
                disabled={!canZoom || zoomLevel <= 0.5}
                aria-label={`Zoom out ${getStepLabel(artifact.step_type)}`}
                title="Zoom out"
              >
                <ZoomOut className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-10 w-10 min-w-0 flex-1 sm:flex-none px-1 text-xs tabular-nums disabled:opacity-100"
                onClick={() => setPanelZoomLevel(artifact.step_type, 1)}
                disabled={!canZoom || zoomLevel === 1}
                aria-label={`Reset zoom ${getStepLabel(artifact.step_type)}`}
                title="Reset zoom"
              >
                <span>{Math.round(zoomLevel * 100)}%</span>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-10 w-10 min-w-0 flex-1 sm:flex-none"
                onClick={() => setPanelZoomLevel(artifact.step_type, zoomLevel + 0.25)}
                disabled={!canZoom || zoomLevel >= 3}
                aria-label={`Zoom in ${getStepLabel(artifact.step_type)}`}
                title="Zoom in"
              >
                <ZoomIn className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-2 pt-0 sm:p-3">
          {artifactError ? (
            <div className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-center">
              <AlertTriangle className="h-8 w-8 text-destructive" />
              <p className="text-sm font-medium text-destructive">{artifactError}</p>
              <Button
                size="sm"
                variant="outline"
                className="h-auto whitespace-normal"
                onClick={() => setRetryToken((n) => n + 1)}
              >
                Reload both photos
              </Button>
            </div>
          ) : preview ? (
            <div
              style={{ height: viewMode === "compare" ? "clamp(31dvh, 60vw, 45dvh)" : "55dvh" }}
              className={`overflow-auto overscroll-contain rounded-lg bg-muted ${
                zoomLevel > 1 ? "cursor-grab active:cursor-grabbing" : ""
              }`}
              ref={(node) => {
                panelViewportRef.current[artifact.step_type] = node;
              }}
              onDoubleClick={(e) => {
                if (!canZoom) return;
                const bounds = e.currentTarget.getBoundingClientRect();
                setPanelZoomLevel(artifact.step_type, zoomLevel > 1 ? 1 : 2.5, {
                  x: e.clientX - bounds.left,
                  y: e.clientY - bounds.top,
                });
              }}
              onMouseDown={(e) => handlePanelMouseDown(zoomLevel, e)}
              onMouseMove={handlePanelMouseMove}
              onMouseUp={handlePanelMouseUp}
              onMouseLeave={handlePanelMouseUp}
            >
              {artifact.content_type?.startsWith("image") && typeof preview === "string" ? (
                <div className="h-full w-full">
                  <div
                    style={{ height: zoomLevel * 100 + "%" }}
                    className={`relative mx-auto ${getKycZoomWidthClass(zoomLevel)}`}
                  >
                    <Image
                      src={preview}
                      alt={getStepLabel(artifact.step_type)}
                      width={1200}
                      height={900}
                      unoptimized
                      draggable={false}
                      loading="eager"
                      onLoad={markReady}
                      onError={failedPreview}
                      className="h-full w-full max-w-none object-contain select-none pointer-events-none"
                    />
                  </div>
                </div>
              ) : artifact.content_type === "application/pdf" ? (
                <div className="flex w-full flex-col h-full">
                  {typeof preview !== "string" && (
                    <DocumentPreview
                      pdfBlob={preview}
                      label={getStepLabel(artifact.step_type)}
                      onOpened={markReady}
                      onPending={() => setLoaded((prev) => ({ ...prev, [artifact.id]: false }))}
                      onFailure={failedPreview}
                    />
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center p-8 text-center">
                  <FileText className="mb-2 h-12 w-12 text-muted-foreground" />
                  <p className="text-sm text-muted-foreground">
                    {artifact.content_type || "Document"}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="flex min-h-[24rem] items-center justify-center rounded-lg bg-muted">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          )}
        </CardContent>
        {onReviewStep && reviewableSteps.includes(artifact.step_type) && (
          <div className="flex flex-wrap gap-2 border-t p-2 sm:p-3">
            <Button
              size="sm"
              className="w-full sm:w-auto"
              variant="outline"
              disabled={isLoading || disableActions}
              onClick={() => reviewArtifact(artifact, "needs_resubmission")}
            >
              Request retake
            </Button>
            <Button
              size="sm"
              className="w-full sm:w-auto"
              variant="destructive"
              disabled={isLoading || disableActions}
              onClick={() => reviewArtifact(artifact, "rejected")}
            >
              Reject
            </Button>
            <Button
              size="sm"
              className="w-full sm:w-auto"
              disabled={
                isLoading ||
                disableActions ||
                reviewChecks.length < 3 ||
                !idArtifact ||
                !selfieArtifact ||
                !previewsReady
              }
              onClick={() => reviewArtifact(artifact, "approved")}
            >
              Approve {artifact.step_type === "selfie" ? "selfie" : "ID"}
            </Button>
          </div>
        )}
      </Card>
    );
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-6xl h-[94dvh] max-h-[94dvh] overflow-hidden flex flex-col gap-0 p-0 sm:p-0">
        <DialogHeader className="shrink-0 border-b p-4 pr-14 text-left">
          <div className="flex w-full items-center justify-between gap-4">
            <div className="flex-1 min-w-0">
              <DialogTitle className="break-words text-base font-semibold sm:text-lg">
                Identity comparison: {reviewSubjectLabel}
              </DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">
                Compare the ID portrait with the selfie. Drag to pan and select the percentage to
                reset zoom.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* Main content area */}
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-5">
          {loading && (
            <div className="flex items-center justify-center h-64">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          )}

          {error && (
            <Card
              role="alert"
              className="border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-950/40"
            >
              <CardContent className="flex items-center gap-3 p-4">
                <AlertTriangle className="h-5 w-5 text-destructive shrink-0" />
                <div className="flex-1">
                  <p className="text-sm font-medium text-destructive">{error}</p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setRetryToken((value) => value + 1);
                  }}
                >
                  <RefreshCw className="h-4 w-4 mr-2" />
                  Retry
                </Button>
              </CardContent>
            </Card>
          )}

          {!loading && !error && comparisonArtifacts.length > 0 && (
            <div className="space-y-4">
              {/* Liveness verdict banner — the single most important signal for
                  deciding whether the selfie is a real, live person. */}
              {livenessVerdict && (
                <div
                  className={`flex items-start gap-3 rounded-md border p-3 text-sm ${
                    livenessVerdict.tone === "bad"
                      ? "border-red-300 bg-red-50 text-destructive dark:border-red-800 dark:bg-red-950/40"
                      : livenessVerdict.tone === "warn"
                        ? "border-meaning-warn/40 bg-meaning-warn/10 text-foreground"
                        : livenessVerdict.tone === "ok"
                          ? "border-meaning-ok/40 bg-meaning-ok/10 text-foreground"
                          : "border-border bg-muted text-foreground"
                  }`}
                >
                  {livenessVerdict.tone === "ok" ? (
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <div>
                    <p className="font-medium">Selfie: {livenessVerdict.label}</p>
                    <p className="mt-0.5 text-xs opacity-90">{livenessVerdict.detail}</p>
                  </div>
                </div>
              )}

              {/* Face-match score when a provider returned one. */}
              {selfieProvider && typeof selfieProvider.face_match_score === "number" && (
                <div className="flex items-center gap-2 rounded-md border border-border bg-muted p-3 text-sm dark:bg-muted">
                  <ScanFace className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <p>
                    Face match (selfie vs ID):{" "}
                    <span className="font-semibold">{selfieProvider.face_match_score}/100</span>
                  </p>
                </div>
              )}

              <div className="flex flex-wrap gap-2" aria-label="Comparison layout">
                {[
                  ["compare", "Side by side"],
                  ["stack", "Stacked"],
                  ["id_doc", "ID only"],
                  ["selfie", "Selfie only"],
                ].map(([value, label]) => (
                  <Button
                    key={value}
                    size="sm"
                    variant={viewMode === value ? "default" : "outline"}
                    aria-pressed={viewMode === value}
                    onClick={() => {
                      setViewMode(value);
                      setLinked(false);
                    }}
                  >
                    {label}
                  </Button>
                ))}
                {(viewMode === "compare" || viewMode === "stack") &&
                  comparisonArtifacts.every((a) => a.content_type.startsWith("image/")) && (
                    <Button
                      size="sm"
                      variant={linked ? "default" : "outline"}
                      aria-pressed={linked}
                      onClick={() => {
                        if (!linked) setPanelZoomLevel("selfie", panelZoom.id_doc);
                        setLinked(!linked);
                      }}
                    >
                      Link zoom
                    </Button>
                  )}
              </div>
              <div
                className={`grid gap-2 sm:gap-4 ${viewMode === "compare" ? "grid-cols-2" : "grid-cols-1"}`}
              >
                <div className={`min-w-0 ${viewMode === "selfie" ? "hidden" : ""}`}>
                  {renderArtifactPanel(idArtifact)}
                </div>
                <div className={`min-w-0 ${viewMode === "id_doc" ? "hidden" : ""}`}>
                  {renderArtifactPanel(selfieArtifact)}
                </div>
              </div>
              {identityCheck && <IdentityCheckPanel check={identityCheck} />}
              {!identityCheck && identityCheckUnavailable && <IdentityCheckUnavailable />}
              {/* Detailed fraud / risk signals for the two images on screen. */}
              {(() => {
                const visibleIds = new Set(comparisonArtifacts.map((a) => a.id));
                const relevantSignals = riskSignals.filter(
                  (s) => !s.artifact_id || visibleIds.has(s.artifact_id)
                );
                const relevant = relevantSignals.filter(
                  (s, index, all) =>
                    all.findIndex(
                      (other) =>
                        other.signal_code === s.signal_code && other.severity === s.severity
                    ) === index
                );
                if (relevant.length === 0) return null;
                return (
                  <div className="space-y-2">
                    <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                      Fraud &amp; risk signals
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {relevant.map((s) => (
                        <span
                          key={s.id}
                          title={s.signal_code}
                          className={`inline-flex max-w-full items-center gap-1 rounded-lg border px-2.5 py-1 text-xs ${
                            SIGNAL_SEVERITY_CLASSES[s.severity] ?? SIGNAL_SEVERITY_CLASSES.info
                          }`}
                        >
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          {SIGNAL_LABELS[s.signal_code] ?? s.signal_code.replace(/_/g, " ")}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {(onApprove || onReviewStep) && (
                <fieldset className="space-y-3 rounded-lg border p-4">
                  <legend className="px-1 text-sm font-semibold">Review before approving</legend>
                  {reviewCheckLabels.map((label) => (
                    <label key={label} className="flex items-start gap-3 text-sm">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 shrink-0 accent-brand-green-600"
                        checked={reviewChecks.includes(label)}
                        onChange={(e) =>
                          setReviewChecks((prev) =>
                            e.target.checked
                              ? [...prev, label]
                              : prev.filter((item) => item !== label)
                          )
                        }
                      />
                      {label}
                    </label>
                  ))}
                  <p className="text-xs text-muted-foreground">
                    Request a retake for glare, missing corners, unclear faces or an incomplete live
                    check. Escalate unavailable security checks; they are not evidence of fraud by
                    themselves.
                  </p>
                </fieldset>
              )}
            </div>
          )}
        </div>

        {/* Action buttons footer */}
        {!loading && !error && comparisonArtifacts.length > 0 && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t bg-background p-3">
            {onReviewStep && (
              <span className="mr-auto text-sm text-muted-foreground" role="status">
                {reviewChecks.length} of 3 checks complete
              </span>
            )}
            <Button variant="outline" onClick={onClose} disabled={isLoading || disableActions}>
              Cancel
            </Button>
            {onResubmit && (
              <Button variant="outline" onClick={onResubmit} disabled={isLoading || disableActions}>
                <RotateCcw className="h-4 w-4 mr-2" />
                Resubmit
              </Button>
            )}
            {onReject && (
              <Button
                variant="destructive"
                onClick={onReject}
                disabled={isLoading || disableActions}
              >
                <X className="h-4 w-4 mr-2" />
                Reject
              </Button>
            )}
            {onApprove && (
              <Button
                variant="default"
                onClick={onApprove}
                disabled={
                  isLoading ||
                  disableActions ||
                  reviewChecks.length < 3 ||
                  !idArtifact ||
                  !selfieArtifact ||
                  !previewsReady
                }
              >
                {isLoading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Approve
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
