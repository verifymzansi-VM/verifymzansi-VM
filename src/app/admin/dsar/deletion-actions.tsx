"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { formatZARShort } from "@/lib/utils/format";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";

/**
 * The deletion steps on a data request (plan B3, item 14): Erase account
 * (typed ERASE; one staff member, owner decision C1), and the closure credit
 * (C3): use a section 14 refund recorded in Payments & refunds (with a reason
 * when it is less than the suggested credit), or record that no credit is due
 * with the reason.
 */
export function DeletionActions({
  requestId,
  revision,
  canErase,
  canDecide,
  refunds,
  decidedRefundId,
  suggestedCents,
}: {
  requestId: string;
  revision: number;
  canErase: boolean;
  canDecide: boolean;
  refunds: Array<{ id: string; amountCents: number; status: string }>;
  decidedRefundId: string | null;
  /** The suggested credit; a smaller refund needs a reason. */
  suggestedCents: number;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<"erase" | "none_due" | "short_credit" | null>(null);
  const [shortRefundId, setShortRefundId] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Nothing typed for one action is left for the next one. */
  function close() {
    setDialog(null);
    setTyped("");
    setReason("");
    setError(null);
  }

  async function send(body: Record<string, unknown>) {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/dsar/deletion", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ requestId, ...body }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.code === "step_up_required") {
        router.push(staffVerifyHref("/staff/two-step?confirm=1", "/admin/dsar"));
        return;
      }
      if (!res.ok) throw new Error(data.error || `Failed (${res.status})`);
      close();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  if (!canErase && !canDecide) return null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {canErase && (
          <Button size="sm" variant="destructive" onClick={() => setDialog("erase")}>
            Erase account
          </Button>
        )}
        {canDecide && (
          <>
            <Button size="sm" variant="outline" asChild>
              <Link href="/admin/payments">Record credit</Link>
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDialog("none_due")}>
              No credit due
            </Button>
          </>
        )}
      </div>
      {canDecide && refunds.length > 0 && (
        <ul className="space-y-1 text-xs">
          {refunds.map((refund) => (
            <li key={refund.id} className="flex flex-wrap items-center gap-2">
              Section 14 refund {formatZARShort(refund.amountCents)} (
              {refund.status.replace(/_/g, " ")})
              {refund.id === decidedRefundId ? (
                <span className="text-muted-foreground">· used as the credit</span>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7"
                  disabled={busy}
                  onClick={() => {
                    if (refund.amountCents >= suggestedCents) {
                      void send({ action: "credited", refundId: refund.id });
                      return;
                    }
                    setShortRefundId(refund.id);
                    setDialog("short_credit");
                  }}
                >
                  Use this refund
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && !dialog && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      <Dialog open={dialog === "erase"} onOpenChange={(open) => !busy && !open && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Erase account</DialogTitle>
            <DialogDescription>
              The account closes now: the person is signed out and their posts leave the site. It is
              erased after 30 days, and the person gets one email to stop it. Type ERASE to confirm.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`erase-${requestId}`}>Type ERASE</Label>
            <Input
              id={`erase-${requestId}`}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy || typed !== "ERASE"}
              onClick={() => send({ action: "erase", revision, confirmation: typed })}
            >
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Erase account
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={dialog === "none_due" || dialog === "short_credit"}
        onOpenChange={(open) => !busy && !open && close()}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialog === "short_credit" ? "Credit below the suggested one" : "No credit due"}
            </DialogTitle>
            <DialogDescription>
              {dialog === "short_credit"
                ? `This refund is less than the suggested credit of ${formatZARShort(suggestedCents)}. Say why.`
                : "For a company, close corporation, trust, partnership or association, or when the credit is R0."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`no-credit-${requestId}`}>Reason</Label>
            <Textarea
              id={`no-credit-${requestId}`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              rows={3}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button
              disabled={busy || reason.trim().length < 5}
              onClick={() =>
                send(
                  dialog === "short_credit"
                    ? { action: "credited", refundId: shortRefundId, reason: reason.trim() }
                    : { action: "none_due", reason: reason.trim() }
                )
              }
            >
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Record
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
