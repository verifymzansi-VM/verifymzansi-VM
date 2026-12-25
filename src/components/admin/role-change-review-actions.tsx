"use client";

import { useState } from "react";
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
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";

export function RoleChangeReviewActions({
  decisionId,
  payloadVersion,
  change,
  canApprove,
  canWithdraw,
  blockedReason,
}: {
  decisionId: string;
  payloadVersion: number;
  /** The change in words, for the confirmation ("Thando D. · 1a2b3c4d…: Member to Moderator"). */
  change: string;
  canApprove: boolean;
  canWithdraw: boolean;
  blockedReason: string | null;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(action: "approve" | "reject") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/governance/roles", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(
          action === "approve" ? { action, decisionId, payloadVersion } : { action, decisionId }
        ),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === "step_up_required" || data.code === "mfa_required") {
          router.push(
            staffVerifyHref(data.verifyUrl ?? "/staff/two-step", "/admin/governance/roles")
          );
          return;
        }
        setError(data.error ?? "The change could not be saved. Reload and try again.");
        return;
      }
      setConfirming(false);
      router.refresh();
    } catch {
      setError("The change could not be confirmed. Reload the roster before trying again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      {blockedReason && <p className="text-xs text-muted-foreground">{blockedReason}</p>}
      <div className="flex flex-wrap gap-2">
        {canApprove && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() => {
              setError(null);
              setConfirming(true);
            }}
          >
            Approve change
          </Button>
        )}
        {(canApprove || canWithdraw) && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => send("reject")}>
            {canWithdraw ? "Withdraw proposal" : "Reject change"}
          </Button>
        )}
      </div>
      {error && !confirming && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <Dialog open={confirming} onOpenChange={(open) => !busy && setConfirming(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Approve this role change?</DialogTitle>
            <DialogDescription>
              {change}. It takes effect as soon as you approve it.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => send("approve")}>
              Yes, approve
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
