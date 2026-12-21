"use client";

import { createContext, useContext, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { fetchStaffEvidence } from "@/lib/auth/staff-evidence-fetch";
import type { ClaimItemType, ClaimQueue, ClaimView } from "@/lib/services/queue-claims";

/**
 * Queue claim state for a queue screen. The server enforces claims on every
 * decision; this only shows who holds what and disables buttons that would
 * be refused anyway.
 */
interface QueueClaimsValue {
  claims: Record<string, ClaimView>;
  /** Moderators must hold a claim to decide. */
  mustClaim: boolean;
  /** Governors and admins can free someone else's claim. */
  canFree: boolean;
}

const QueueClaimsContext = createContext<QueueClaimsValue>({
  claims: {},
  mustClaim: false,
  canFree: false,
});

export function QueueClaimsProvider({
  children,
  ...value
}: QueueClaimsValue & { children: React.ReactNode }) {
  return <QueueClaimsContext.Provider value={value}>{children}</QueueClaimsContext.Provider>;
}

/** Claim state for one item, and whether this viewer may decide it now. */
export function useQueueClaim(type: ClaimItemType, id: string) {
  const { claims } = useContext(QueueClaimsContext);
  const claim = claims[`${type}:${id}`];
  const heldByOther = Boolean(claim && !claim.mine);
  const blocked = heldByOther || !claim?.mine;
  const blockedReason = heldByOther
    ? `${claim?.holderName ?? "Another moderator"} is working on this`
    : blocked
      ? "Claim items from the queue to decide them"
      : null;
  return { claim, blocked, blockedReason, heldByOther };
}

/** Whether this viewer is senior staff (governor or admin). */
export function useCanFreeClaims() {
  return useContext(QueueClaimsContext).canFree;
}

/** Render-prop form of useQueueClaim for rows rendered inside a map. A row
 * says only who else holds it: the claim bar above the queue already says
 * to claim items, once (never repeat information on a screen). */
export function ClaimGate({
  type,
  id,
  children,
}: {
  type: ClaimItemType;
  id: string;
  children: (state: {
    blocked: boolean;
    blockedReason: string | null;
    heldByOther: boolean;
  }) => React.ReactNode;
}) {
  const { blocked, blockedReason, heldByOther } = useQueueClaim(type, id);
  return <>{children({ blocked, blockedReason, heldByOther })}</>;
}

export async function postQueue(body: Record<string, unknown>) {
  const res = await fetchStaffEvidence("/api/admin/queue", {
    method: "POST",
    headers: withCsrfHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "That did not work. Try again.");
  return data as { message?: string };
}

export function ClaimBadge({ type, id }: { type: ClaimItemType; id: string }) {
  const { canFree } = useContext(QueueClaimsContext);
  const { claim } = useQueueClaim(type, id);
  if (!claim) return null;

  return (
    <span className="inline-flex items-center gap-1.5">
      <Badge variant={claim.mine ? "default" : "outline"} className="text-[10px]">
        {claim.mine ? "Claimed by you" : `Claimed by ${claim.holderName}`}
      </Badge>
      {claim.mine && <ClaimCountdown expiresAt={claim.expiresAt} />}
      {!claim.mine && canFree && <FreeClaimButton type={type} id={id} />}
    </span>
  );
}

/** Whole minutes until the claim ends, rounded up; null once it has ended. */
function claimMinutesLeft(expiresAt: string, now = Date.now()): number | null {
  const left = Date.parse(expiresAt) - now;
  return Number.isFinite(left) && left > 0 ? Math.ceil(left / 60_000) : null;
}

/** "12 min left · Extend" on an item I hold. Extend renews all my claims. */
function ClaimCountdown({ expiresAt }: { expiresAt: string }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const minutes = claimMinutesLeft(expiresAt);
  // A claim lasts 15 or 30 minutes; a longer time is not a real lease.
  if (minutes === null || minutes > 60) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <span suppressHydrationWarning>{minutes} min left</span>
      <ExtendClaimsButton />
    </span>
  );
}

/** Renews every claim I hold, then reloads the queue. */
function ExtendClaimsButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  async function extend() {
    setBusy(true);
    setError(null);
    try {
      await postQueue({ action: "renew" });
      startTransition(() => router.refresh());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not extend claim");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="h-6 px-2 text-xs"
        onClick={(event) => {
          event.stopPropagation();
          void extend();
        }}
        disabled={busy}
        title="Adds time to every item you hold"
      >
        Extend
      </Button>
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </>
  );
}

/** Governors and admins free a claim so anyone can pick the item up. */
function FreeClaimButton({ type, id }: { type: ClaimItemType; id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  async function free() {
    const reason = window.prompt("Why free this item for someone else?");
    if (!reason || reason.trim().length < 5) return;
    setBusy(true);
    setError(null);
    try {
      await postQueue({
        action: "reassign",
        itemType: type,
        itemId: id,
        to: null,
        reason: reason.trim(),
      });
      startTransition(() => router.refresh());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not free claim");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="h-6 px-2 text-xs"
        onClick={() => void free()}
        disabled={busy}
      >
        Free
      </Button>
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </>
  );
}

export function QueueClaimBar({
  queue,
  myClaims,
  canClaim,
}: {
  queue: ClaimQueue;
  myClaims: number;
  canClaim: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  // "You have N new items" is out of date once the held items are decided.
  const [seenClaims, setSeenClaims] = useState(myClaims);
  if (myClaims !== seenClaims) {
    if (myClaims < seenClaims) setMessage(null);
    setSeenClaims(myClaims);
  }

  if (!canClaim) return null;
  const claimMinutes = queue === "kyc" || queue === "business_kyc" ? 30 : 15;

  async function run(action: string, body: Record<string, unknown>) {
    setBusy(action);
    setMessage(null);
    try {
      const data = await postQueue(body);
      if (data.message) setMessage(data.message);
      startTransition(() => router.refresh());
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "That did not work. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border bg-card p-3 text-sm">
      <p className="mr-auto">
        {myClaims === 0
          ? `Claim items to start. Claims last ${claimMinutes} minutes.`
          : `You hold ${myClaims} ${myClaims === 1 ? "item" : "items"} in this queue.`}
      </p>
      <Button
        size="sm"
        onClick={() => run("claim", { action: "claim", queue, limit: 10 })}
        disabled={busy !== null}
      >
        {busy === "claim" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
        Claim next 10
      </Button>
      {myClaims > 0 && (
        <>
          <Button
            size="sm"
            variant="outline"
            onClick={() => run("renew", { action: "renew" })}
            disabled={busy !== null}
          >
            Keep my items
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => run("release", { action: "release" })}
            disabled={busy !== null}
          >
            Release all my items
          </Button>
        </>
      )}
      {message && (
        <p role="status" className="w-full text-xs text-muted-foreground">
          {message}
        </p>
      )}
    </div>
  );
}
