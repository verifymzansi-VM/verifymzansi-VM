"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Loader2 } from "lucide-react";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import type { DsarCase } from "@/types/database";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";

interface DsarActionButtonsProps {
  requestId: string;
  status: "submitted" | "in_progress";
  requestType: DsarCase["type"];
  identityVerified: boolean;
  revision?: number;
}

export function DsarActionButtons({
  requestId,
  status,
  requestType,
  identityVerified,
  revision,
}: DsarActionButtonsProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCompleteDialog, setShowCompleteDialog] = useState(false);
  const [completionNotes, setCompletionNotes] = useState("");
  const [showIdentityDialog, setShowIdentityDialog] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [decision, setDecision] = useState<"approve" | "reject">("approve");
  const [deletionAttestation, setDeletionAttestation] = useState("");
  const busy = isPending || submitting;
  const isDeletion = requestType === "deletion";
  // The server asks for the same minimum.
  const attestationMissing = isDeletion && deletionAttestation.trim().length < 10;

  function askToConfirm(next: "approve" | "reject") {
    setError(null);
    setDecision(next);
    setConfirming(true);
  }

  async function checkResponse(res: Response) {
    if (res.ok) return true;
    const data = await res.json().catch(() => ({}));
    if (data.code === "step_up_required" || data.code === "mfa_required") {
      router.push(
        staffVerifyHref(
          data.code === "step_up_required" ? "/staff/two-step?confirm=1" : "/staff/two-step",
          "/admin/dsar"
        )
      );
      return false;
    }
    throw new Error(data.error || `Failed (${res.status})`);
  }

  async function handleDecision(decision: "approve" | "reject" | "verify_identity") {
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/admin/dsar/decide", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ requestId, decision, revision }),
      });

      if (!(await checkResponse(res))) return;

      setShowIdentityDialog(false);
      setConfirming(false);
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleComplete() {
    setError(null);
    if (!identityVerified || attestationMissing) return;
    setSubmitting(true);

    try {
      const res = await fetch("/api/admin/dsar/complete", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          requestId,
          revision,
          notes: completionNotes.trim() || undefined,
          deletionAttestation: isDeletion ? deletionAttestation.trim() : undefined,
        }),
      });

      if (!(await checkResponse(res))) return;

      startTransition(() => {
        router.refresh();
      });
      setShowCompleteDialog(false);
      setCompletionNotes("");
      setDeletionAttestation("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        {!identityVerified && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              setError(null);
              setShowIdentityDialog(true);
            }}
          >
            Verify identity
          </Button>
        )}
        {status === "submitted" ? (
          <>
            <Button size="sm" onClick={() => askToConfirm("approve")} disabled={busy}>
              Approve request
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="text-destructive"
              onClick={() => askToConfirm("reject")}
              disabled={busy}
            >
              Reject request
            </Button>
          </>
        ) : (
          <>
            <Button
              size="sm"
              onClick={() => {
                setError(null);
                setShowCompleteDialog(true);
              }}
              disabled={busy || !identityVerified}
            >
              Complete request
            </Button>
            {/* A deletion in progress can still be rejected until the account
                is erased: this stops an erasure ordered by mistake. */}
            {isDeletion && (
              <Button
                size="sm"
                variant="outline"
                className="text-destructive"
                onClick={() => askToConfirm("reject")}
                disabled={busy}
              >
                Reject request
              </Button>
            )}
          </>
        )}
      </div>
      {!identityVerified && status === "in_progress" && (
        <p className="text-xs text-muted-foreground">
          Verify identity before completing this request.
        </p>
      )}
      {error && !showCompleteDialog && !showIdentityDialog && !confirming && (
        <p role="alert" className="text-xs text-destructive max-w-[180px] text-right">
          {error}
        </p>
      )}

      <Dialog
        open={confirming}
        onOpenChange={(open) => {
          if (busy || open) return;
          setConfirming(false);
          setError(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {decision === "reject" ? "Reject this data request?" : "Approve this data request?"}
            </DialogTitle>
            <DialogDescription>
              {decision === "reject"
                ? "The requester is emailed that the request could not be processed. This cannot be undone here."
                : "The requester is emailed that the request was approved, and work on it starts."}
              {isDeletion &&
                (decision === "reject"
                  ? " Any erasure this request ordered stops, unless another open request also orders it. An account that is already closed stays closed until it is reopened by hand."
                  : " Approving does not close or erase the account.")}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setConfirming(false);
                setError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              variant={decision === "reject" ? "destructive" : "default"}
              disabled={busy}
              onClick={() => handleDecision(decision)}
            >
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {decision === "reject" ? "Reject and email" : "Approve and email"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={showIdentityDialog}
        onOpenChange={(open) => {
          if (busy) return;
          setShowIdentityDialog(open);
          setError(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Verify requester identity</DialogTitle>
            <DialogDescription>
              Confirm only after you have independently checked that the requester is the person
              whose data is requested. This records your verification in the audit trail.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setShowIdentityDialog(false);
                setError(null);
              }}
            >
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => handleDecision("verify_identity")}>
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}I have verified the
              requester&apos;s identity
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={showCompleteDialog}
        onOpenChange={(open) => {
          if (busy) return;
          setShowCompleteDialog(open);
          if (!open) {
            setError(null);
            setCompletionNotes("");
            setDeletionAttestation("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Complete data request</DialogTitle>
            <DialogDescription>
              The requester is emailed that the request is completed. The summary is optional: it is
              kept with the request and is not in that email.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor={`dsar-complete-notes-${requestId}`} className="text-sm font-medium">
              Completion summary
            </Label>
            <Textarea
              id={`dsar-complete-notes-${requestId}`}
              value={completionNotes}
              onChange={(e) => setCompletionNotes(e.target.value)}
              placeholder="Summarise what was delivered or how the request was fulfilled..."
              rows={4}
              maxLength={2000}
              disabled={busy}
            />
          </div>

          {isDeletion && (
            <div className="space-y-1.5">
              <Label htmlFor={`dsar-deletion-attestation-${requestId}`}>
                Deletion attestation (required)
              </Label>
              <p id={`dsar-deletion-help-${requestId}`} className="text-sm text-muted-foreground">
                First use Erase account: the account closes at once and is erased after 30 days.
                This request can only be completed once the account is erased. If no account matches
                the request, first delete by hand any data held about the person. Completing the
                request records your statement (at least 10 characters); it does not delete data.
              </p>
              <Textarea
                id={`dsar-deletion-attestation-${requestId}`}
                aria-describedby={`dsar-deletion-help-${requestId}`}
                value={deletionAttestation}
                onChange={(e) => setDeletionAttestation(e.target.value)}
                required
                maxLength={2000}
                disabled={busy}
                rows={4}
              />
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowCompleteDialog(false);
                setError(null);
                setCompletionNotes("");
                setDeletionAttestation("");
              }}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              onClick={handleComplete}
              disabled={busy || !identityVerified || attestationMissing}
            >
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Confirm completion
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
