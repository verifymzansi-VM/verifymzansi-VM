"use client";

import { BrandShield as Shield } from "@/components/shared/brand-shield";
import { useRef, useState } from "react";
import { fetchStaffEvidence } from "@/lib/auth/staff-evidence-fetch";
import { formatRelativeTime } from "@/lib/utils/format";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SlaBadge } from "./sla-badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { AlertTriangle, EyeOff, Ban, XCircle, Flag, Loader2 } from "lucide-react";
import { calculateSlaState, slaSortPriority } from "@/lib/utils/sla";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { useToast } from "@/hooks/use-toast";
import { ClaimBadge, useQueueClaim } from "./queue-claims";
import type { ReportItem } from "@/lib/admin/report-item";

/** "Take action" for one report, disabled while someone else holds it. */
function ReportActionButton({
  reportId,
  onOpen,
  awaitingDecision,
}: {
  reportId: string;
  onOpen: () => void;
  awaitingDecision?: boolean;
}) {
  const { blocked, blockedReason, heldByOther } = useQueueClaim("report", reportId);
  const reason = awaitingDecision ? "Awaiting an independent decision" : blockedReason;
  // The claim bar above says to claim items, once; a row names only another holder.
  const shown = awaitingDecision || heldByOther ? reason : null;
  return (
    <div className="flex flex-shrink-0 flex-col items-end gap-1">
      <ClaimBadge type="report" id={reportId} />
      <Button
        size="sm"
        variant="outline"
        onClick={onOpen}
        disabled={blocked || awaitingDecision}
        title={reason ?? undefined}
      >
        Take action
      </Button>
      {shown && <p className="text-[13px] text-muted-foreground">{shown}</p>}
    </div>
  );
}

interface FlaggingQueueTableProps {
  reports: ReportItem[];
  onActionComplete?: () => void;
  readOnly?: boolean;
  /** Governors and admins may hide content and apply emergency containment. */
  canEnforceDirectly?: boolean;
}

const SEVERITY_FILTER = ["all", "high", "standard"] as const;

const ENFORCEMENT_ACTIONS = [
  { value: "warn", label: "Warn account", icon: AlertTriangle, direct: false },
  { value: "hide", label: "Hide this content", icon: EyeOff, direct: true },
  { value: "suspend", label: "Suspend account", icon: Shield, direct: false },
  { value: "ban", label: "Ban account", icon: Ban, direct: false },
  { value: "dismiss", label: "Dismiss report", icon: XCircle, direct: false },
];

const SUSPEND_DURATIONS = [1, 3, 7, 14, 30];

export function FlaggingQueueTable({
  reports,
  onActionComplete,
  readOnly = false,
  canEnforceDirectly = false,
}: FlaggingQueueTableProps) {
  const { toast } = useToast();
  const [emergency, setEmergency] = useState(false);
  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [selectedReport, setSelectedReport] = useState<ReportItem | null>(null);
  const [action, setAction] = useState("");
  const [reason, setReason] = useState("");
  const [duration, setDuration] = useState(7);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const selectionVersion = useRef(0),
    pendingVersion = useRef<number | null>(null);

  // Filter and sort reports
  const filtered = reports
    .filter((r) => severityFilter === "all" || r.severity === severityFilter)
    .map((r) => ({
      ...r,
      sla: calculateSlaState(r.created_at, r.severity),
    }))
    .sort((a, b) => slaSortPriority(a.sla.state) - slaSortPriority(b.sla.state));

  function openAction(report: ReportItem) {
    selectionVersion.current++;
    setLoading(false);
    setSelectedReport(report);
    setAction("");
    setReason("");
    setDuration(7);
    setEmergency(false);
    setError("");
  }

  function closeDialog() {
    selectionVersion.current++;
    setLoading(false);
    setSelectedReport(null);
    setAction("");
    setReason("");
    setError("");
  }

  async function submitAction() {
    const version = selectionVersion.current;
    if (pendingVersion.current === version) return;
    if (!selectedReport || !action) {
      setError("Please select an action.");
      return;
    }
    if (action === "dismiss" && !reason.trim()) {
      setError("Dismissal requires a reason.");
      return;
    }

    pendingVersion.current = version;
    setLoading(true);
    setError("");

    try {
      const res = await fetchStaffEvidence("/api/admin/flagging/action", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          reportId: selectedReport.id,
          ...(selectedReport.foundation ? { foundation: selectedReport.foundation } : {}),
          action,
          reason: reason || undefined,
          durationDays: action === "suspend" ? duration : undefined,
          emergency: emergency && (action === "suspend" || action === "ban") ? true : undefined,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "The action could not be saved. Try again.");
      }

      if (version !== selectionVersion.current) {
        onActionComplete?.();
        return;
      }
      toast({ title: data.message ?? "Done." });
      closeDialog();
      onActionComplete?.();
    } catch (err) {
      if (version !== selectionVersion.current) return;
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      if (pendingVersion.current === version) pendingVersion.current = null;
      if (version === selectionVersion.current) setLoading(false);
    }
  }

  if (!reports.length) {
    return (
      <div className="text-center py-6 text-muted-foreground">
        <Flag className="h-8 w-8 mx-auto mb-3 opacity-50" />
        <p className="text-sm">
          {readOnly ? "No resolved reports for this area." : "No open reports for this area."}
        </p>
      </div>
    );
  }

  return (
    <>
      {/* Severity Filter */}
      <div className="flex flex-wrap gap-2 mb-4">
        {SEVERITY_FILTER.map((s) => (
          <Button
            key={s}
            size="sm"
            variant={severityFilter === s ? "default" : "outline"}
            className="text-xs capitalize"
            onClick={() => setSeverityFilter(s)}
          >
            {s === "all" ? "All" : s}
          </Button>
        ))}
      </div>

      <div className="space-y-3">
        {filtered.map((report) => (
          <Card
            key={report.id}
            className={
              report.sla.state === "breached"
                ? "border-destructive/50 bg-destructive/5"
                : report.sla.state === "at-risk"
                  ? "border-amber-300 bg-amber-50/50 dark:bg-amber-950/20"
                  : ""
            }
          >
            <CardContent className="py-4">
              <div className="flex items-center gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge
                      variant={report.severity === "high" ? "destructive" : "secondary"}
                      className="text-[10px]"
                    >
                      {report.severity}
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                      {report.category.replace(/_/g, " ")}
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                      {report.target_type}
                    </Badge>
                    <SlaBadge state={report.sla.state} hoursRemaining={report.sla.hoursRemaining} />
                  </div>
                  {report.description && (
                    <p className="text-sm mt-1 line-clamp-2">{report.description}</p>
                  )}
                  <p className="text-xs text-muted-foreground mt-1">
                    Report #{report.id.slice(0, 8)} &middot; {formatRelativeTime(report.created_at)}{" "}
                    &middot; SLA:{" "}
                    {report.sla.hoursRemaining > 0
                      ? `${Math.floor(report.sla.hoursRemaining)}h remaining`
                      : "Breached"}
                  </p>
                </div>
                {!readOnly && (
                  <ReportActionButton
                    reportId={report.id}
                    awaitingDecision={report.awaitingDecision}
                    onOpen={() => openAction(report)}
                  />
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Enforcement Action Dialog */}
      <Dialog
        open={!readOnly && !!selectedReport}
        onOpenChange={(open: boolean) => !open && closeDialog()}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Act on report</DialogTitle>
            <DialogDescription>
              Report #{selectedReport?.id.slice(0, 8)} &middot;{" "}
              {selectedReport?.category.replace(/_/g, " ")} &middot; {selectedReport?.severity}{" "}
              severity
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {/* Action Selection */}
            <div>
              <Label className="text-sm font-medium">Action</Label>
              <div className="grid grid-cols-1 gap-2 mt-2">
                {ENFORCEMENT_ACTIONS.filter((ea) => canEnforceDirectly || !ea.direct).map((ea) => {
                  const Icon = ea.icon;
                  return (
                    <button
                      key={ea.value}
                      onClick={() => setAction(ea.value)}
                      className={`flex items-center gap-3 rounded-md border px-3 py-2 text-sm transition-colors text-left ${
                        action === ea.value
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border hover:bg-muted"
                      }`}
                    >
                      <Icon className="h-4 w-4 flex-shrink-0" />
                      <span>{ea.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Suspend Duration */}
            {action === "suspend" && (
              <div>
                <Label className="text-sm font-medium">Duration</Label>
                <select
                  title="Suspension duration"
                  aria-label="Suspension duration"
                  value={duration}
                  onChange={(e) => setDuration(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-md border border-input bg-muted px-3 py-2 text-sm"
                >
                  {SUSPEND_DURATIONS.map((days) => (
                    <option key={days} value={days}>
                      {days === 1 ? "1 day" : `${days} days`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Reason */}
            <div>
              <Label className="text-sm font-medium">
                Reason {action === "dismiss" && <span className="text-destructive">*</span>}
              </Label>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason for this enforcement action..."
                rows={3}
                className="mt-1.5"
              />
            </div>

            {(action === "suspend" || action === "ban") && (
              <div className="space-y-3 rounded-md border border-destructive/30 bg-destructive/10 p-3">
                <p className="text-sm text-destructive">
                  {emergency
                    ? "The account is suspended for 72 hours now. Someone else must approve the full action before then, or it lapses."
                    : "This is a proposal. It takes effect only when another governor or admin approves it."}
                </p>
                {canEnforceDirectly && (
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={emergency}
                      onChange={(e) => setEmergency(e.target.checked)}
                      className="mt-1 accent-brand-green-600"
                    />
                    <span>Contain now (emergency, up to 72 hours) — for ongoing fraud or harm</span>
                  </label>
                )}
              </div>
            )}
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button variant="outline" onClick={closeDialog} disabled={loading}>
              Cancel
            </Button>
            <Button
              onClick={submitAction}
              disabled={loading || !action}
              variant={action === "ban" || action === "suspend" ? "destructive" : "default"}
            >
              {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {action === "suspend" || action === "ban"
                ? emergency
                  ? "Contain account"
                  : "Send for approval"
                : "Apply action"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
