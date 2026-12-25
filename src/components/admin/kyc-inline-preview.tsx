"use client";

import { fetchLatestKycArtifact } from "@/lib/auth/kyc-metadata-fetch";
import { asksForNewerCode, fetchStaffEvidence } from "@/lib/auth/staff-evidence-fetch";

import { useState, useEffect, useRef, useCallback } from "react";
import { Loader2, ImageIcon, FileText, AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getKycEvidenceErrorMessage } from "./kyc-evidence-errors";
import {
  getCachedKycArtifactBlob,
  setCachedKycArtifactBlob,
} from "@/lib/utils/kyc-artifact-blob-cache";
import { unaskedRequest } from "@/lib/admin/unasked-request";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import type { NativeIdentityScope } from "@/lib/admin/native-identity-review";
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

interface KycInlinePreviewProps {
  reviewScope?: NativeIdentityScope;
  stepId: string;
  userId: string;
  stepType: string;
  /** Called with the fetched artifact when the user clicks the thumbnail */
  onClickPreview?: (artifact: Artifact) => void;
}

/**
 * Lazy-loaded inline thumbnail for a KYC artifact.
 * Uses IntersectionObserver to defer fetching until the card scrolls into view.
 * Fetches the first artifact for the step from the metadata endpoint,
 * then loads the decrypted blob via the evidence proxy.
 */
export function KycInlinePreview({
  reviewScope,
  stepId,
  userId,
  stepType,
  onClickPreview,
}: KycInlinePreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  // The photo loads by itself, also after a background refresh, so only a
  // press on its button may move the person to the two-step page.
  const pressedRef = useRef(false);
  const allowedToLoad = Boolean(reviewScope);

  // IntersectionObserver — trigger load when card scrolls into viewport
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    if (typeof IntersectionObserver === "undefined") {
      // Defer past the synchronous effect body so the fallback does not
      // trigger a cascading render (react-hooks/set-state-in-effect).
      queueMicrotask(() => setIsVisible(true));
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Fetch artifact metadata + blob once visible
  useEffect(() => {
    const pressed = pressedRef.current;
    pressedRef.current = false;
    if (!isVisible || !allowedToLoad) return;

    let cancelled = false;
    const createdUrls: string[] = [];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    const request = pressed ? undefined : unaskedRequest;

    async function loadThumbnail() {
      setLoading(true);
      setError(null);
      setNeedsCode(false);
      setArtifact(null);
      setBlobUrl(null);

      async function fetchEvidenceByArtifactId(target: Artifact) {
        const evidenceRes = await fetchStaffEvidence(`/api/admin/verification/evidence`, {
          ...request,
          method: "POST",
          signal: controller.signal,
          headers: withCsrfHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(nativeEvidenceBody(target)),
        });

        if (evidenceRes.ok) {
          return {
            ok: true as const,
            blob: await evidenceRes.blob(),
          };
        }

        const data = await evidenceRes.json().catch(() => null);
        if (!cancelled) setNeedsCode(asksForNewerCode(data?.code));
        return {
          ok: false as const,
          code: data?.code as string | undefined,
          errorMessage: getKycEvidenceErrorMessage(
            data?.code,
            data?.error || "Failed to load document"
          ),
        };
      }

      try {
        // 1. Resolve the latest uploaded photo through the authorized metadata endpoint.
        const metaRes = await fetchStaffEvidence(`/api/admin/verification/evidence/metadata`, {
          ...request,
          method: "POST",
          signal: controller.signal,
          headers: withCsrfHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ stepId, userId }),
        });
        if (!metaRes.ok) {
          const data = await metaRes.json().catch(() => null);
          if (data?.code === "not_found" || data?.code === "not_linked") {
            if (!cancelled) setError("No document uploaded");
            return;
          }
          if (!cancelled) setNeedsCode(asksForNewerCode(data?.code));
          throw new Error(
            getKycEvidenceErrorMessage(data?.code, data?.error || "Failed to load metadata")
          );
        }
        const meta = await metaRes.json();

        // Find matching artifact for this step type
        const artifacts: Artifact[] = meta.artifacts || [];
        const match = artifacts
          .filter((a) => a.step_type === stepType)
          .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];

        if (!match) {
          if (!cancelled) setError("No document uploaded");
          return;
        }

        if (!cancelled) setArtifact(match);

        // A retry must also recover from a cached image that failed to decode.
        const cachedBlob = retryCount === 0 ? getCachedKycArtifactBlob(match.id) : null;
        if (cachedBlob) {
          if (!cancelled) {
            setArtifact(inspectedEvidenceArtifact(match, cachedBlob));
            const cachedUrl = URL.createObjectURL(cachedBlob);
            createdUrls.push(cachedUrl);
            setBlobUrl(cachedUrl);
            setLoading(false);
          }
          return;
        }

        // 2. Fetch decrypted blob. If artifact ID is stale, refresh metadata and retry once.
        let resolvedArtifact = match;
        let evidenceResult = await fetchEvidenceByArtifactId(match);

        if (!evidenceResult.ok && evidenceResult.code === "not_found") {
          const latestForStep = await fetchLatestKycArtifact<Artifact>(
            userId,
            stepType,
            controller.signal,
            request
          );
          if (latestForStep && latestForStep.id !== match.id) {
            resolvedArtifact = latestForStep;
            evidenceResult = await fetchEvidenceByArtifactId(latestForStep);
          }
        }

        if (!evidenceResult.ok) {
          throw new Error(evidenceResult.errorMessage || "Failed to load document");
        }

        const blob = evidenceResult.blob;
        if (!cancelled) {
          setArtifact(inspectedEvidenceArtifact(resolvedArtifact, blob));
          setCachedKycArtifactBlob(resolvedArtifact.id, blob);
          const url = URL.createObjectURL(blob);
          createdUrls.push(url);
          setBlobUrl(url);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            controller.signal.aborted
              ? "Photo loading timed out. Please retry."
              : err instanceof Error
                ? err.message
                : "Load failed"
          );
        }
      } finally {
        clearTimeout(timeout);
        if (!cancelled) setLoading(false);
      }
    }

    void loadThumbnail();

    return () => {
      cancelled = true;
      clearTimeout(timeout);
      controller.abort();
      createdUrls.forEach((url) => URL.revokeObjectURL(url));
      setBlobUrl(null);
      setArtifact(null);
      setLoading(false);
    };
  }, [
    isVisible,
    stepId,
    userId,
    stepType,
    retryCount,
    allowedToLoad,
    reviewScope?.caseVersion,
    reviewScope?.submissionId,
    reviewScope?.claimGeneration,
    reviewScope?.claimNonce,
  ]);

  // Cleanup blob URL on unmount
  useEffect(() => {
    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [blobUrl]);

  const handleRetry = useCallback(() => {
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      setBlobUrl(null);
    }
    setArtifact(null);
    setError(null);
    pressedRef.current = true;
    setRetryCount((count) => count + 1);
  }, [blobUrl]);

  const handleClick = useCallback(() => {
    if (!loading && !error && artifact && blobUrl && onClickPreview) {
      onClickPreview(artifact);
    }
  }, [artifact, onClickPreview, loading, error, blobUrl]);

  const isImage = artifact?.content_type?.startsWith("image/");

  return (
    <div
      ref={containerRef}
      className="flex-shrink-0 w-[100px] h-[100px] rounded-lg border border-border bg-muted overflow-hidden relative cursor-pointer group"
      onContextMenu={(e) => e.preventDefault()}
      // While it only offers to confirm, the button inside is the one control.
      {...(!needsCode && {
        onClick: handleClick,
        role: "button",
        tabIndex: 0,
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleClick();
          }
        },
        "aria-label": `Preview ${stepType.replace("_", " ")} document`,
      })}
    >
      {/* Loading skeleton */}
      {loading && (
        <div className="flex items-center justify-center h-full w-full">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      )}

      {/* Error state */}
      {error && !loading && (
        <div className="flex flex-col items-center justify-center h-full w-full p-1 text-center">
          {error === "No document uploaded" ? (
            <>
              <FileText className="h-5 w-5 text-muted-foreground" />
              <span className="text-xs text-muted-foreground mt-1 leading-tight">No document</span>
            </>
          ) : needsCode && allowedToLoad ? (
            <Button
              type="button"
              variant="link"
              className="h-full w-full whitespace-normal p-0 text-xs"
              aria-label={`Confirm to see this ${stepType.replace("_", " ")} document`}
              onClick={(e) => {
                e.stopPropagation();
                handleRetry();
              }}
            >
              Confirm to see this
            </Button>
          ) : (
            <>
              <AlertTriangle className="h-4 w-4 text-destructive" />
              <span
                className="mt-1 line-clamp-3 text-xs leading-tight text-destructive"
                title={error}
              >
                {error}
              </span>
              <Button
                type="button"
                aria-label="Retry loading photo"
                variant="ghost"
                size="sm"
                className="h-5 px-1 mt-1"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRetry();
                }}
              >
                <RefreshCw className="h-3 w-3" />
              </Button>
            </>
          )}
        </div>
      )}

      {/* Image thumbnail */}
      {blobUrl && !loading && !error && isImage && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/no-noninteractive-element-interactions -- onError handles failed image decoding, not user interaction. */}
          <img
            src={blobUrl}
            alt={`${stepType.replace("_", " ")} document thumbnail`}
            className="h-full w-full bg-black object-contain select-none"
            draggable={false}
            onError={() => setError("This photo could not be displayed. Try loading it again.")}
          />
          {/* Mini watermark */}
          <div
            className="pointer-events-none absolute inset-0 flex items-center justify-center"
            aria-hidden="true"
          >
            <span className="select-none text-[8px] font-bold tracking-wide opacity-25 text-destructive -rotate-[30deg] whitespace-nowrap">
              CONFIDENTIAL
            </span>
          </div>
          {/* Hover overlay */}
          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
            <ImageIcon className="h-5 w-5 text-white opacity-0 group-hover:opacity-100 transition-opacity drop-shadow" />
          </div>
        </>
      )}

      {/* PDF thumbnail */}
      {blobUrl && !loading && !error && !isImage && (
        <div className="flex flex-col items-center justify-center h-full w-full">
          <FileText className="h-8 w-8 text-brand-blue/60" />
          <span className="text-xs text-muted-foreground mt-1">PDF</span>
          {/* Hover overlay */}
          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
            <FileText className="h-5 w-5 text-white opacity-0 group-hover:opacity-100 transition-opacity drop-shadow" />
          </div>
        </div>
      )}

      {/* Not yet in viewport placeholder */}
      {!isVisible && !loading && !error && !blobUrl && (
        <div className="flex items-center justify-center h-full w-full">
          <ImageIcon className="h-5 w-5 text-muted-foreground" />
        </div>
      )}

      {/* Print protection — moved to globals.css for CSP nonce compliance */}
    </div>
  );
}
