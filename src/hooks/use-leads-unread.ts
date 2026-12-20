"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useRealtime } from "@/hooks/use-realtime";
import { getOwnerColumn, type OwnerColumn } from "@/lib/account/compat";
import { LEADS_UNREAD_URL, sharedInboxRead } from "@/lib/notifications/shared-inbox-reads";

interface UseLeadsUnreadResult {
  unreadCount: number;
  isLoading: boolean;
}

export function useLeadsUnread(initialUnreadCount?: number): UseLeadsUnreadResult {
  const { user, isAuthenticated } = useAuth();
  const userId = user?.id;
  const [ownerColumn, setOwnerColumn] = useState<OwnerColumn | null>(null);
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount ?? 0);
  const [isLoading, setIsLoading] = useState(false);

  const enabled = useMemo(
    () => Boolean(isAuthenticated && userId && ownerColumn),
    [isAuthenticated, userId, ownerColumn]
  );

  const refreshUnreadCount = useCallback(async () => {
    if (!userId) {
      setUnreadCount(0);
      return;
    }

    // A realtime signal: one fresh request for every badge and alert on the
    // page (shared-inbox-reads).
    const result = await sharedInboxRead(LEADS_UNREAD_URL, { fresh: true });

    if (!result.ok) {
      return;
    }

    const payload = result.data as {
      unreadCount?: number;
      accountId?: string;
    } | null;
    if (payload?.accountId && payload.accountId !== userId) return;
    if (typeof payload?.unreadCount === "number") {
      setUnreadCount(payload.unreadCount);
    }
  }, [userId]);

  useEffect(() => {
    if (!isAuthenticated || !userId) {
      queueMicrotask(() => {
        setOwnerColumn(null);
        setUnreadCount(0);
      });
      return;
    }

    let cancelled = false;

    async function hydrateUnreadCount() {
      const hasInitialCount = initialUnreadCount !== undefined;
      if (hasInitialCount) {
        setUnreadCount(initialUnreadCount);
      } else {
        setIsLoading(true);
      }
      try {
        const { getRestoredFoundationBrowserClient } =
          await import("@/lib/foundation/restored-browser-client");
        if (cancelled) return;
        const supabase = getRestoredFoundationBrowserClient();
        const detectedOwnerColumn = await getOwnerColumn(supabase, "leads");
        if (!cancelled) {
          setOwnerColumn(detectedOwnerColumn);
        }

        if (hasInitialCount) return;

        const result = await sharedInboxRead(LEADS_UNREAD_URL);

        if (!result.ok || cancelled) {
          return;
        }

        const payload = result.data as {
          unreadCount?: number;
          accountId?: string;
        } | null;
        if (payload?.accountId && payload.accountId !== userId) return;

        if (!cancelled) {
          setUnreadCount(typeof payload?.unreadCount === "number" ? payload.unreadCount : 0);
        }
      } catch {
        if (!cancelled) {
          setOwnerColumn(null);
          if (!hasInitialCount) setUnreadCount(0);
        }
      } finally {
        if (!cancelled && !hasInitialCount) {
          setIsLoading(false);
        }
      }
    }

    void hydrateUnreadCount();

    return () => {
      cancelled = true;
    };
  }, [initialUnreadCount, isAuthenticated, userId]);

  useRealtime({
    table: "leads",
    event: "*",
    filterColumn: ownerColumn ?? undefined,
    filterValue: userId,
    enabled,
    onEvent: () => {
      void refreshUnreadCount();
    },
  });

  return { unreadCount, isLoading };
}
