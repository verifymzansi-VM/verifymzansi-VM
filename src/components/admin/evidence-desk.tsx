"use client";

import { fetchStaffEvidence } from "@/lib/auth/staff-evidence-fetch";

import { BrandShield as ShieldCheck } from "@/components/shared/brand-shield";
import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import {
  Loader2,
  Search,
  AlertTriangle,
  Eye,
  FileText,
  Camera,
  MapPin,
  Phone,
  Columns2,
} from "lucide-react";
import { EvidenceViewer } from "./evidence-viewer";
import { EvidenceMetadataPanel } from "./evidence-metadata-panel";
import { EvidenceDecisionControls } from "./evidence-decision-controls";
import { kycStatusLabel, kycStepLabel } from "./kyc-review-constants";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import type { Artifact, EvidenceMetadata, EvidenceStep } from "./evidence-types";

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

const STEP_ICONS: Record<string, React.ReactNode> = {
  phone: <Phone className="h-4 w-4" />,
  id_doc: <FileText className="h-4 w-4" />,
  selfie: <Camera className="h-4 w-4" />,
  location: <MapPin className="h-4 w-4" />,
};

const RISK_COLORS: Record<string, string> = {
  critical: "bg-destructive/10 text-destructive border-destructive/30",
  high: "bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/40 dark:text-orange-200 dark:border-orange-800",
  medium:
    "bg-yellow-100 text-yellow-800 border-yellow-200 dark:bg-yellow-950/40 dark:text-yellow-200 dark:border-yellow-800",
  low: "bg-green-100 text-green-800 border-green-200 dark:bg-green-950/40 dark:text-green-200 dark:border-green-800",
};

const SIGNAL_SEVERITY_COLORS: Record<string, string> = {
  block: "bg-destructive/10 text-destructive border-destructive/30",
  warn: "bg-yellow-100 text-yellow-800 border-yellow-200 dark:bg-yellow-950/40 dark:text-yellow-200 dark:border-yellow-800",
  info: "bg-green-100 text-green-800 border-green-200 dark:bg-green-950/40 dark:text-green-200 dark:border-green-800",
};

function getLatestArtifactForStep(artifacts: Artifact[], stepType: string): Artifact | null {
  const matches = artifacts
    .filter((artifact) => artifact.step_type === stepType)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  return matches[0] ?? null;
}

/* ------------------------------------------------------------------ */
/*  Main Component                                                     */
/* ------------------------------------------------------------------ */

export function EvidenceDeskClient({
  initialStepId,
  initialUserId,
}: {
  initialStepId?: string;
  initialUserId?: string;
}) {
  const { toast } = useToast();
  const router = useRouter();
  const [stepId, setStepId] = useState(initialStepId ?? "");
  const [userId, setUserId] = useState(initialUserId ?? "");
  const [loading, setLoading] = useState(false);
  const [metadata, setMetadata] = useState<EvidenceMetadata | null>(null);
  const [selectedStep, setSelectedStep] = useState<EvidenceStep | null>(null);
  const [selectedArtifact, setSelectedArtifact] = useState<Artifact | null>(null);
  const [comparisonMode, setComparisonMode] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const [readyImages, setReadyImages] = useState<Record<string, boolean>>({});
  const recordInspectedArtifact = useCallback((inspected: Artifact) => {
    const merge = (current: Artifact) =>
      current.id === inspected.id &&
      (current.content_type !== inspected.content_type ||
        current.file_size_bytes !== inspected.file_size_bytes)
        ? {
            ...current,
            content_type: inspected.content_type,
            file_size_bytes: inspected.file_size_bytes,
          }
        : current;
    setMetadata((current) =>
      current ? { ...current, artifacts: current.artifacts.map(merge) } : current
    );
    setSelectedArtifact((current) => (current ? merge(current) : current));
  }, []);
  const accountProfile = metadata?.accountProfile ?? metadata?.sellerProfile ?? null;
  const verificationStatus = accountProfile?.account_verification_status;
  const idPhoto = metadata && getLatestArtifactForStep(metadata.artifacts, "id_doc");
  const selfie = metadata && getLatestArtifactForStep(metadata.artifacts, "selfie");
  const pairReady = Boolean(
    comparisonMode &&
    idPhoto &&
    selfie &&
    readyImages[idPhoto.id] &&
    readyImages[selfie.id] &&
    selectedStep?.foundation &&
    [idPhoto, selfie].some((a) => a.id === selectedStep.id) &&
    [idPhoto, selfie].every(
      (a) => JSON.stringify(a.foundation) === JSON.stringify(selectedStep.foundation)
    )
  );
  const clearReview = useCallback(() => {
    requestRef.current?.abort();
    setMetadata(null);
    setSelectedStep(null);
    setSelectedArtifact(null);
    setReadyImages({});
    setComparisonMode(false);
    setLoading(false);
  }, []);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) clearReview();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      requestRef.current?.abort();
      document.removeEventListener("visibilitychange", hide);
    };
  }, [clearReview]);

  const fetchMetadata = useCallback(
    async (sid?: string, uid?: string) => {
      const queryStepId = sid ?? stepId;
      const queryUserId = uid ?? userId;
      if (!queryStepId && !queryUserId) return;

      clearReview();
      const controller = new AbortController();
      requestRef.current = controller;
      setLoading(true);
      try {
        const res = await fetchStaffEvidence(`/api/admin/verification/evidence/metadata`, {
          method: "POST",
          signal: controller.signal,
          headers: withCsrfHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            ...(queryStepId ? { stepId: queryStepId } : {}),
            ...(queryUserId ? { userId: queryUserId } : {}),
          }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "Failed to fetch evidence");
        }
        const data: EvidenceMetadata = await res.json();
        if (controller.signal.aborted) return;
        setMetadata(data);
        setComparisonMode(
          Boolean(
            getLatestArtifactForStep(data.artifacts, "id_doc") &&
            getLatestArtifactForStep(data.artifacts, "selfie")
          )
        );

        // Auto-select first step
        if (data.steps.length > 0) {
          const initialSelectedStep =
            data.steps.find((step) => step.id === queryStepId) ?? data.steps[0];
          setSelectedStep(initialSelectedStep);
          setSelectedArtifact(
            getLatestArtifactForStep(data.artifacts, initialSelectedStep.step_type)
          );
        } else if (data.artifacts.length > 0) {
          setSelectedArtifact(data.artifacts[0]);
        } else {
          setSelectedArtifact(null);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        toast({
          title: "Error loading evidence",
          description: err instanceof Error ? err.message : "Please try again.",
          variant: "destructive",
        });
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [stepId, userId, toast, clearReview]
  );

  // Auto-fetch if initial params provided
  useEffect(() => {
    if (initialStepId || initialUserId) {
      queueMicrotask(() => {
        void fetchMetadata(initialStepId, initialUserId);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    void fetchMetadata();
  }

  function handleDecisionComplete() {
    // Refresh metadata after a decision
    void fetchMetadata();
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {/* Search bar */}
      <Card className="border-border">
        <CardContent className="pt-6">
          <form noValidate onSubmit={handleSearch} className="flex flex-wrap items-end gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="stepId" className="text-xs">
                Step ID
              </Label>
              <Input
                id="stepId"
                placeholder="Verification step UUID"
                value={stepId}
                onChange={(e) => {
                  clearReview();
                  setStepId(e.target.value);
                }}
                className="w-72"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="userId" className="text-xs">
                User ID
              </Label>
              <Input
                id="userId"
                placeholder="Account user UUID"
                value={userId}
                onChange={(e) => {
                  clearReview();
                  setUserId(e.target.value);
                }}
                className="w-72"
              />
            </div>
            <Button
              type="submit"
              disabled={loading || (!stepId && !userId)}
              variant="outline"
              className="gap-2"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
              Load evidence
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Main content */}
      {loading && (
        <div className="flex items-center justify-center py-6">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      )}

      {metadata && !loading && (
        <div className="grid gap-6 xl:grid-cols-3">
          {/* Left: Steps + Decision Controls */}
          <div className="space-y-4 xl:col-span-1">
            {/* Account info */}
            {accountProfile && (
              <Card className="border-border">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium">Account profile</CardTitle>
                </CardHeader>
                <CardContent className="space-y-1 text-sm">
                  <p className="font-medium">{accountProfile.display_name}</p>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-xs">
                      {verificationStatus ? kycStatusLabel(verificationStatus) : "Status unknown"}
                    </Badge>
                    {accountProfile.location_province && (
                      <span className="text-xs text-muted-foreground">
                        {accountProfile.location_city}, {accountProfile.location_province}
                      </span>
                    )}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Steps list */}
            <Card className="border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Verification steps</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {metadata.steps.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No steps found.</p>
                ) : (
                  metadata.steps.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => {
                        setSelectedStep(s);
                        if (!["id_doc", "selfie"].includes(s.step_type)) {
                          setComparisonMode(false);
                          setReadyImages({});
                        }
                        setSelectedArtifact(
                          getLatestArtifactForStep(metadata.artifacts, s.step_type)
                        );
                      }}
                      className={`w-full rounded-md border p-3 text-left text-sm transition-colors hover:bg-muted ${
                        selectedStep?.id === s.id
                          ? "border-brand-blue bg-brand-blue/5"
                          : "border-border"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-2 font-medium">
                          {STEP_ICONS[s.step_type] ?? <Eye className="h-4 w-4" />}
                          {kycStepLabel(s.step_type)}
                        </span>
                        <Badge
                          variant="outline"
                          className={`text-xs ${
                            s.status === "approved"
                              ? "border-brand-green/40 text-brand-green"
                              : s.status === "rejected"
                                ? "border-destructive/40 text-destructive"
                                : "border-amber-400/40 text-amber-700 dark:text-amber-300"
                          }`}
                        >
                          {kycStatusLabel(s.status)}
                        </Badge>
                      </div>
                      {s.risk_level && (
                        <div className="mt-1 flex items-center gap-2">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium capitalize ${
                              RISK_COLORS[s.risk_level] ?? ""
                            }`}
                          >
                            {s.risk_level} risk
                          </span>
                          {s.risk_score !== null && (
                            <span className="text-xs text-muted-foreground">
                              Score: {s.risk_score}
                            </span>
                          )}
                        </div>
                      )}
                      {s.auto_status && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Automatic check: {kycStatusLabel(s.auto_status)}
                        </p>
                      )}
                    </button>
                  ))
                )}
              </CardContent>
            </Card>

            {/* Risk signals */}
            {metadata.riskSignals.length > 0 && (
              <Card className="border-border">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-sm font-medium">
                    <AlertTriangle className="h-4 w-4 text-meaning-warn" />
                    Risk signals
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {metadata.riskSignals.map((rs) => (
                    <div
                      key={rs.id}
                      className={`rounded-md border p-2 text-xs ${
                        SIGNAL_SEVERITY_COLORS[rs.severity] ?? "border-border"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-medium capitalize">
                          {rs.signal_code.replace(/_/g, " ")}
                        </p>
                        <Badge variant="outline" className="uppercase">
                          {rs.severity}
                        </Badge>
                      </div>
                      {rs.value_json && Object.keys(rs.value_json).length > 0 && (
                        <pre className="mt-1 max-h-24 overflow-auto rounded bg-muted p-1.5 text-xs break-all whitespace-pre-wrap text-muted-foreground dark:bg-muted">
                          {JSON.stringify(rs.value_json, null, 2)}
                        </pre>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* Decision controls */}
            {selectedStep && selectedStep.status === "pending" && (
              <EvidenceDecisionControls
                key={selectedStep.id}
                step={selectedStep}
                onComplete={handleDecisionComplete}
                approvalBlocked={Boolean(selectedStep.foundation) && !pairReady}
              />
            )}
          </div>

          {/* Right: Evidence viewer + metadata */}
          <div className="space-y-4 xl:col-span-2">
            {/* Artifact selector */}
            {metadata.artifacts.length > 1 &&
              (() => {
                const idArtifact = getLatestArtifactForStep(metadata.artifacts, "id_doc");
                const selfieArtifact = getLatestArtifactForStep(metadata.artifacts, "selfie");
                const canCompare = !!(idArtifact && selfieArtifact);

                return (
                  <Card className="border-border">
                    <CardContent className="flex flex-wrap items-center gap-2 pt-4">
                      {metadata.artifacts.map((a) => (
                        <Button
                          key={a.id}
                          variant={
                            !comparisonMode && selectedArtifact?.id === a.id ? "default" : "outline"
                          }
                          size="sm"
                          onClick={() => {
                            setComparisonMode(false);
                            setReadyImages({});
                            setSelectedStep(
                              metadata.steps.find((step) => step.id === a.id) ?? null
                            );
                            setSelectedArtifact(a);
                          }}
                          className="gap-1 text-xs"
                        >
                          <FileText className="h-3 w-3" />
                          {kycStepLabel(a.step_type)}: {a.artifact_kind.replace(/_/g, " ")}
                        </Button>
                      ))}
                      {canCompare && (
                        <Button
                          variant={comparisonMode ? "default" : "outline"}
                          size="sm"
                          onClick={() => {
                            setReadyImages({});
                            setComparisonMode(!comparisonMode);
                          }}
                          className="gap-1 text-xs"
                        >
                          <Columns2 className="h-3 w-3" />
                          Compare ID &amp; selfie
                        </Button>
                      )}
                    </CardContent>
                  </Card>
                );
              })()}

            {/* Evidence viewer */}
            {comparisonMode &&
              (() => {
                const idArtifact = getLatestArtifactForStep(metadata.artifacts, "id_doc");
                const selfieArtifact = getLatestArtifactForStep(metadata.artifacts, "selfie");

                return idArtifact && selfieArtifact ? (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <EvidenceViewer
                      key={idArtifact.id}
                      artifact={idArtifact}
                      onInspected={recordInspectedArtifact}
                      onPreviewReady={() =>
                        setReadyImages((prev) => ({ ...prev, [idArtifact.id]: true }))
                      }
                      onPreviewUnavailable={() =>
                        setReadyImages((prev) => ({ ...prev, [idArtifact.id]: false }))
                      }
                    />
                    <EvidenceViewer
                      key={selfieArtifact.id}
                      onPreviewReady={() =>
                        setReadyImages((prev) => ({ ...prev, [selfieArtifact.id]: true }))
                      }
                      onPreviewUnavailable={() =>
                        setReadyImages((prev) => ({ ...prev, [selfieArtifact.id]: false }))
                      }
                      artifact={selfieArtifact}
                      onInspected={recordInspectedArtifact}
                    />
                  </div>
                ) : null;
              })()}

            {!comparisonMode &&
              (selectedArtifact ? (
                <EvidenceViewer
                  key={selectedArtifact.id}
                  artifact={selectedArtifact}
                  onInspected={recordInspectedArtifact}
                />
              ) : (
                <Card className="border-border">
                  <CardContent className="flex flex-col items-center justify-center py-6 text-center">
                    <Eye className="h-8 w-8 text-muted-foreground" />
                    <p className="mt-3 text-sm text-muted-foreground">
                      No artifact selected. Select a step or artifact to view evidence.
                    </p>
                  </CardContent>
                </Card>
              ))}

            {/* Metadata panel */}
            <EvidenceMetadataPanel
              step={selectedStep}
              artifact={selectedArtifact}
              providerResults={metadata.providerResults}
              accessLog={metadata.accessLog}
            />
          </div>
        </div>
      )}

      {!metadata && !loading && (
        <Card className="border-border">
          <CardContent className="flex flex-col items-center justify-center py-6 text-center">
            <ShieldCheck className="h-8 w-8 text-muted-foreground" />
            <p className="mt-3 text-sm text-muted-foreground">
              Enter a Step ID or User ID above to load verification evidence.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
