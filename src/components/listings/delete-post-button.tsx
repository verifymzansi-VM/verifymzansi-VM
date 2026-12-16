"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import type { MarketplaceArea } from "@/types/enums";
import { usePostActionFields } from "@/hooks/use-post-action-fields";
import { useToast } from "@/hooks/use-toast";
import {
  businessDeleteLosses,
  businessDeleteWarning,
} from "@/lib/business-verification/delete-warning";
import type { CheckCase, CheckStickers } from "@/lib/business-verification/check-status";

interface DeletePostButtonProps {
  itemId: string;
  area: MarketplaceArea;
  expectedRevision?: number;
  contentType?: "listing" | "business" | "promotion";
  /** Optional label override (default: "Delete") */
  label?: string;
}

/** How long "Yes, delete" ignores clicks after it appears, so a double-click
 * on Delete cannot confirm before the warning has been seen. */
export const CONFIRM_ARM_MS = 600;

const BADGE_CHECK_UNAVAILABLE =
  "We could not check this business's badges. Deleting a business removes any badge or check on it.";

type BadgeCheck = { state: "idle" | "loading" | "done"; warning: string | null };

export function DeletePostButton({
  itemId,
  area,
  expectedRevision,
  contentType,
  label = "Delete",
}: DeletePostButtonProps) {
  const actionFields = usePostActionFields();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [armed, setArmed] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [badgeCheck, setBadgeCheck] = useState<BadgeCheck>({ state: "idle", warning: null });
  const [refreshing, startRefresh] = useTransition();
  // Set synchronously, so a second click before React re-renders sends nothing.
  const inFlight = useRef(false);
  const toasted = useRef(false);
  const deletedRef = useRef(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const { toast } = useToast();
  const isBusiness = contentType === "business";

  // Arm "Yes, delete" a moment after it appears; keyboard focus moves to the
  // safe choice (the Delete button it replaced is gone).
  useEffect(() => {
    if (!confirming) return;
    keepRef.current?.focus();
    const timer = setTimeout(() => setArmed(true), CONFIRM_ARM_MS);
    return () => clearTimeout(timer);
  }, [confirming]);

  // A business: read its badges and open checks to warn before deleting it.
  useEffect(() => {
    if (!confirming || !isBusiness) return;
    let cancelled = false;
    fetch(`/api/businesses/${encodeURIComponent(itemId)}/verification`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("unavailable");
        const data = (await res.json()) as { stickers: CheckStickers; cases?: CheckCase[] };
        return businessDeleteWarning(businessDeleteLosses(data.stickers, data.cases ?? []));
      })
      .catch(() => BADGE_CHECK_UNAVAILABLE)
      .then((warning) => {
        if (!cancelled) setBadgeCheck({ state: "done", warning });
      });
    return () => {
      cancelled = true;
    };
  }, [confirming, isBusiness, itemId]);

  // Say "Post deleted" only once the list has reloaded without the post, so
  // the message and the list agree. The reload normally removes this row (and
  // this button) in the same render the refresh finishes, so the message is
  // sent as the button leaves; the toast lives outside the row, so it stays.
  const toastRef = useRef(toast);
  useEffect(() => {
    toastRef.current = toast;
  }, [toast]);
  useEffect(() => {
    if (deleted && !refreshing && !toasted.current) {
      toasted.current = true;
      toastRef.current({ title: "Post deleted", variant: "success" });
    }
  }, [deleted, refreshing]);
  useEffect(
    () => () => {
      if (deletedRef.current && !toasted.current) {
        toasted.current = true;
        toastRef.current({ title: "Post deleted", variant: "success" });
      }
    },
    []
  );

  function openConfirm() {
    setArmed(false);
    setBadgeCheck({ state: isBusiness ? "loading" : "idle", warning: null });
    setConfirming(true);
  }

  async function handleDelete() {
    if (inFlight.current || deleted || !armed) return;
    inFlight.current = true;
    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/content/delete", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          itemId,
          area,
          ...actionFields(itemId, expectedRevision, "delete", area, contentType),
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Failed to delete");
        inFlight.current = false;
        return;
      }

      // Keep the row busy until the refreshed list has arrived.
      deletedRef.current = true;
      setDeleted(true);
      startRefresh(() => router.refresh());
    } catch {
      setError("Network error. Please try again.");
      inFlight.current = false;
    } finally {
      setLoading(false);
    }
  }

  if (deleted) {
    return (
      <p role="status" className="inline-flex h-11 items-center gap-1.5 px-3 text-sm">
        {refreshing ? (
          <>
            <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
            Deleting…
          </>
        ) : (
          "Deleted"
        )}
      </p>
    );
  }

  if (confirming) {
    const checkingBadges = isBusiness && badgeCheck.state !== "done";
    return (
      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label="Delete this post?"
      >
        <p className="w-full text-xs text-muted-foreground">This can&apos;t be undone.</p>
        {badgeCheck.warning ? (
          <p role="alert" className="w-full text-xs font-medium text-destructive">
            {badgeCheck.warning}
          </p>
        ) : null}
        {/* "Keep it" sits where Delete was, so a second click lands on the safe
            choice; "Yes, delete" is beside it and waits a moment before it works. */}
        <Button
          variant="ghost"
          size="sm"
          className="h-11 px-3"
          onClick={() => setConfirming(false)}
          disabled={loading}
          ref={keepRef}
        >
          Keep it
        </Button>
        <Button
          variant="destructive"
          size="sm"
          className="h-11 gap-1.5 px-4"
          onClick={handleDelete}
          disabled={loading || !armed || checkingBadges}
          aria-busy={loading || checkingBadges}
        >
          {loading || checkingBadges ? (
            <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          )}
          Yes, delete
        </Button>
        {error && (
          <p role="alert" className="inline-form-error">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="ghost"
        size="sm"
        className="h-11 gap-1.5 px-3 text-destructive hover:bg-destructive/10 hover:text-destructive"
        onClick={openConfirm}
      >
        <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
        {label}
      </Button>
      {error && (
        <p role="alert" className="inline-form-error">
          {error}
        </p>
      )}
    </div>
  );
}
