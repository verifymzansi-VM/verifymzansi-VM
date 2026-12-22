"use client";

import { useEffect, useRef, useCallback, useState } from "react";
import { useDebouncedCallback } from "@/hooks/use-debounce";
import { useHydrated } from "@/hooks/use-hydrated";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import {
  saveDraft,
  loadDraft,
  clearDraft,
  type DraftFlow,
  type DraftEnvelope,
} from "@/lib/post-drafts/storage";
import {
  isUntouchedForm,
  withFormWork,
  type AutofilledFields,
  type FormSnapshot,
  type LinkedFields,
} from "@/lib/post-drafts/form-work";

/* ------------------------------------------------------------------ */
/*  Server sync helpers                                                */
/* ------------------------------------------------------------------ */

async function saveToServer<T>(
  flow: DraftFlow,
  owner: string,
  step: number,
  data: T
): Promise<void> {
  // A stalled save gives up, so it can never hold back the delete queued
  // behind it (the delete after a successful submit).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DRAFT_SAVE_TIMEOUT_MS);
  try {
    await fetch("/api/drafts", {
      method: "PUT",
      headers: withCsrfHeaders({ "Content-Type": "application/json", "X-Draft-Account": owner }),
      body: JSON.stringify({ flow: serverFlow(flow), step, data }),
      signal: controller.signal,
    });
  } catch {
    // Server save is best-effort; localStorage is the primary store.
  } finally {
    clearTimeout(timer);
  }
}

/** How long one draft save to the server may take. */
export const DRAFT_SAVE_TIMEOUT_MS = 10_000;

// Tourism replaced the promotion wizard; retain its persisted database key.
function serverFlow(flow: DraftFlow): DraftFlow {
  return flow === "tourism" ? "promotion" : flow;
}

async function loadFromServer<T>(
  flow: DraftFlow,
  owner: string
): Promise<DraftEnvelope<T> | null | undefined> {
  try {
    const res = await fetch(`/api/drafts?flow=${encodeURIComponent(serverFlow(flow))}`, {
      headers: { "X-Draft-Account": owner },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return undefined;
    const { draft } = await res.json();
    if (!draft) return null;
    return {
      v: 1,
      savedAt: new Date(draft.saved_at).getTime(),
      step: draft.step,
      data: draft.data as T,
    };
  } catch {
    return undefined;
  }
}

async function deleteFromServer(flow: DraftFlow, owner: string): Promise<void> {
  try {
    // keepalive: the form navigates away straight after a successful submit.
    await fetch(`/api/drafts?flow=${encodeURIComponent(serverFlow(flow))}`, {
      method: "DELETE",
      headers: withCsrfHeaders({ "X-Draft-Account": owner }),
      keepalive: true,
    });
  } catch {
    // Best-effort.
  }
}

/**
 * Returns helpers to autosave a create-post form's serializable state to
 * localStorage **and** the server, and restore it on mount.
 * localStorage is the primary fast cache; the server persists across devices.
 *
 * @param flow       – Which create-post flow ("listing" | "promotion" | "business")
 * @param userId     – Authenticated user id (required to scope the draft key)
 * @param enabled    – Set false while userId is unknown to prevent saving empty drafts
 *
 * Pages call `save` on every change; the write waits for a pause in typing,
 * and only then does `lastSavedAt` (the "Saved" note) change, so a key press
 * never redraws the page a second time.
 *
 * Until the check for an earlier draft has finished nothing is written: the
 * latest `save` waits, and is written once the check finds no draft. When it
 * finds one the page asks first, and `mergeDraft` keeps what was typed.
 *
 * Pages report the form with `noteForm`; its first report is the form as it
 * opened. A form nobody has filled in is never saved as a draft.
 */
export function usePostDraftAutosave<T extends object>(
  flow: DraftFlow,
  userId: string | null | undefined,
  enabled: boolean = true
) {
  const hydrated = useHydrated();
  const restoreRef = useRef<{
    key: string;
    promise: Promise<DraftEnvelope<T> | null>;
    ready: boolean;
    canSync: boolean;
  } | null>(null);

  /** The form as last reported by the page. */
  const formRef = useRef<FormSnapshot<T> | null>(null);
  /** The latest save asked for while the draft check was still running. */
  const waitingRef = useRef<{ key: string; step: number; data: T } | null>(null);
  /** This visit has written a draft (since the last discard). */
  const wroteRef = useRef(false);

  const noteForm = useCallback((data: T, autofilled: AutofilledFields<T> = {}) => {
    formRef.current = { blank: formRef.current?.blank ?? data, data, autofilled };
  }, []);

  /* ---------- save (debounced 800ms to localStorage, 5s to server) ---------- */

  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const save = useDebouncedCallback((step: number, data: T) => {
    if (!userId || !enabled || !restoreRef.current?.ready) return;
    saveDraft<T>(flow, userId, step, data);
    wroteRef.current = true;
    setLastSavedAt(Date.now());
  }, 800);

  // Server requests run one after another, so a save still on its way can
  // never land after the delete that follows a successful submit.
  const serverQueue = useRef<Promise<void>>(Promise.resolve());
  const queueServer = useCallback((request: () => Promise<void>) => {
    serverQueue.current = serverQueue.current.then(request, request);
  }, []);

  // A delete waiting behind a save still on its way. Closing the tab would
  // lose it (the draft would come back), so leaving the page sends it at once
  // with keepalive instead of waiting.
  const pendingDelete = useRef<{ flow: DraftFlow; owner: string } | null>(null);
  useEffect(() => {
    const flush = () => {
      const waiting = pendingDelete.current;
      if (!waiting) return;
      pendingDelete.current = null;
      void deleteFromServer(waiting.flow, waiting.owner);
    };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);

  const serverSync = useDebouncedCallback((step: number, data: T) => {
    if (!userId || !enabled || !restoreRef.current?.canSync) return;
    queueServer(() => saveToServer<T>(flow, userId, step, data));
  }, 5_000);

  const saveAll = useCallback(
    (step: number, data: T) => {
      if (!userId || !enabled) return;
      if (!wroteRef.current && formRef.current && isUntouchedForm(formRef.current)) {
        // Nothing entered (or it was cleared again): no empty draft.
        waitingRef.current = null;
        save.cancel();
        serverSync.cancel();
        return;
      }
      if (!restoreRef.current?.ready) {
        waitingRef.current = { key: `${flow}:${userId}`, step, data };
        return;
      }
      save(step, data);
      serverSync(step, data);
    },
    [save, serverSync, flow, userId, enabled]
  );

  /** Saves what was entered while the draft check ran. */
  const saveWaiting = useCallback(() => {
    const waiting = waitingRef.current;
    waitingRef.current = null;
    if (waiting && waiting.key === `${flow}:${userId}`) saveAll(waiting.step, waiting.data);
  }, [saveAll, flow, userId]);

  /* ---------- restore (once, after hydration) ---------- */

  const restore = useCallback((): Promise<DraftEnvelope<T> | null> => {
    if (!hydrated || !userId || !enabled) return Promise.resolve(null);
    const key = `${flow}:${userId}`;
    if (restoreRef.current?.key === key) return restoreRef.current.promise;
    const local = loadDraft<T>(flow, userId);
    const entry = {
      key,
      ready: false,
      canSync: false,
      promise: Promise.resolve<DraftEnvelope<T> | null>(null),
    };
    restoreRef.current = entry;
    entry.promise = loadFromServer<T>(flow, userId).then((server) => {
      if (restoreRef.current !== entry) return null;
      entry.ready = true;
      // If loading failed, retain local editing without overwriting an unknown
      // server draft. A subsequent mount can retry synchronization.
      entry.canSync = server !== undefined;
      if (!server && !local) saveWaiting();
      if (!server || (local && local.savedAt >= server.savedAt)) return local;
      saveDraft<T>(flow, userId, server.step, server.data);
      return server;
    });
    return entry.promise;
  }, [hydrated, userId, flow, enabled, saveWaiting]);

  /** The saved draft with what the poster already entered kept on top. */
  const mergeDraft = useCallback(
    (saved: T, linked?: LinkedFields<T>): T =>
      formRef.current ? withFormWork(saved, formRef.current, linked) : saved,
    []
  );

  /* ---------- discard ---------- */

  const discard = useCallback(() => {
    if (!userId) return;
    save.cancel();
    serverSync.cancel();
    // The earlier draft is gone, so there is nothing left to check: what is
    // entered from here on is a new draft.
    restoreRef.current = {
      key: `${flow}:${userId}`,
      promise: Promise.resolve(null),
      ready: true,
      canSync: true,
    };
    waitingRef.current = null;
    wroteRef.current = false;
    setLastSavedAt(null);
    clearDraft(flow, userId);
    const waiting = { flow, owner: userId };
    pendingDelete.current = waiting;
    queueServer(async () => {
      // Already sent when the page was left.
      if (pendingDelete.current !== waiting) return;
      pendingDelete.current = null;
      await deleteFromServer(flow, userId);
    });
  }, [userId, flow, save, serverSync, queueServer]);

  /* Cancel pending saves on unmount */
  useEffect(
    () => () => {
      save.cancel();
      serverSync.cancel();
    },
    [save, serverSync, userId, flow]
  );

  return {
    save: saveAll,
    saveWaiting,
    noteForm,
    restore,
    mergeDraft,
    discard,
    lastSavedAt,
    setLastSavedAt,
  } as const;
}
