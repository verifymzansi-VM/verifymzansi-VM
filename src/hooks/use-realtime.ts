"use client";

import { useEffect, useRef, useCallback, useId } from "react";
import { createLogger } from "@/lib/utils/logger";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { subscribeFoundationOwnerInbox } from "@/lib/foundation/owner-inbox-realtime";

const log = createLogger("useRealtime");

interface UseRealtimeOptions {
  /** Supabase table to subscribe to */
  table: string;
  /** Event filter: INSERT, UPDATE, DELETE, or * for all */
  event?: "INSERT" | "UPDATE" | "DELETE" | "*";
  /** Optional filter column (e.g., "user_id") */
  filterColumn?: string;
  /** Optional filter value (e.g., the current user's ID) */
  filterValue?: string;
  /** Callback when a matching event is received */
  onEvent: (payload: Record<string, unknown>) => void;
  /** Optional callback reporting whether the Realtime channel is currently connected */
  onConnectionChange?: (connected: boolean) => void;
  /** Whether the subscription is active (default: true) */
  enabled?: boolean;
}

/**
 * Hook for subscribing to Supabase Realtime changes on a table.
 * Automatically manages channel lifecycle on mount/unmount.
 *
 * @example
 * ```tsx
 * useRealtime({
 *   table: "verification_steps",
 *   event: "UPDATE",
 *   filterColumn: "user_id",
 *   filterValue: user.id,
 *   onEvent: (payload) => {
 *     console.log("Verification updated:", payload);
 *     refresh();
 *   },
 * });
 * ```
 */
export function useRealtime({
  table,
  event = "*",
  filterColumn,
  filterValue,
  onEvent,
  onConnectionChange,
  enabled = true,
}: UseRealtimeOptions) {
  const channelRef = useRef<RealtimeChannel | null>(null);
  const clientRef = useRef<SupabaseClient | null>(null);
  const privateCleanupRef = useRef<(() => void) | null>(null);
  const channelInstanceId = useId().replace(/:/g, "_");
  const callbackRef = useRef(onEvent);
  const connectionCallbackRef = useRef(onConnectionChange);
  useEffect(() => {
    callbackRef.current = onEvent;
    connectionCallbackRef.current = onConnectionChange;
  });

  const cleanup = useCallback(() => {
    privateCleanupRef.current?.();
    privateCleanupRef.current = null;
    if (channelRef.current && clientRef.current) {
      // Use the same singleton client that created the subscription
      clientRef.current.removeChannel(channelRef.current);
      channelRef.current = null;
    }
    connectionCallbackRef.current?.(false);
  }, []);

  useEffect(() => {
    if (!enabled) {
      return cleanup;
    }

    let cancelled = false;

    void import("@/lib/foundation/restored-browser-client")
      .then(({ getRestoredFoundationBrowserClient }) => {
        if (cancelled) return;
        const supabase = getRestoredFoundationBrowserClient();
        clientRef.current = supabase;

        if (table === "leads" || table === "notifications") {
          if (!filterValue) return;
          void supabase.auth
            .getSession()
            .then(async ({ data }) => {
              // A token candidate only: the private channel's database policy checks
              // the signed subject and live session before delivering any signal.
              if (cancelled || !data.session?.access_token || data.session.user.id !== filterValue)
                return;
              const stop = await subscribeFoundationOwnerInbox(
                supabase,
                filterValue,
                data.session.access_token,
                () => {
                  if (!cancelled) callbackRef.current({ eventType: "REVALIDATE" });
                },
                (connected) => {
                  if (!cancelled) connectionCallbackRef.current?.(connected);
                }
              );
              if (cancelled) stop();
              else privateCleanupRef.current = stop;
            })
            .catch(() => {
              if (!cancelled) {
                connectionCallbackRef.current?.(false);
                log.warn("Inbox realtime is unavailable");
              }
            });
          return;
        }

        let filter: string | undefined;
        if (filterColumn && filterValue) {
          filter = `${filterColumn}=eq.${filterValue}`;
        }

        const channel = supabase
          .channel(`realtime:${table}:${event}:${filter || "all"}:${channelInstanceId}`)
          .on(
            "postgres_changes" as "system",
            {
              event,
              schema: "public",
              table,
              ...(filter ? { filter } : {}),
            } as Record<string, unknown>,
            (payload: Record<string, unknown>) => {
              callbackRef.current(payload);
            }
          )
          .subscribe((status, err) => {
            if (status === "SUBSCRIBED") {
              connectionCallbackRef.current?.(true);
            } else if (
              status === "CHANNEL_ERROR" ||
              status === "TIMED_OUT" ||
              status === "CLOSED"
            ) {
              log.warn("Realtime subscription degraded", { table, status, error: err?.message });
              // Graceful degradation — don't let WebSocket failures crash the app.
              // iOS Safari throws SecurityError when CSP blocks wss:// connections;
              // catching here prevents the error from reaching the React error boundary.
              cleanup();
            }
          });

        if (cancelled) {
          supabase.removeChannel(channel);
        } else {
          channelRef.current = channel;
        }
      })
      .catch(() => {
        if (!cancelled) {
          connectionCallbackRef.current?.(false);
        }
      });

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [table, event, filterColumn, filterValue, enabled, cleanup, channelInstanceId]);
}
