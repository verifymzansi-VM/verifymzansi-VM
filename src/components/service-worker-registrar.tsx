"use client";

import { useEffect } from "react";
import { createLogger } from "@/lib/utils/logger";
import { SERVICE_WORKER_VERSION } from "@/lib/service-worker-version";
import { isPlaywrightTestMode } from "@/lib/supabase/playwright-mode";

const log = createLogger("ServiceWorker");
const DEV_SW_CLEANUP_SESSION_KEY = "vm-dev-sw-cleanup-v1";

type CleanupDeps = {
  serviceWorker: Pick<ServiceWorkerContainer, "getRegistrations"> & {
    controller: ServiceWorker | null;
  };
  cacheStorage?: Pick<CacheStorage, "keys" | "delete">;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  reload: () => void;
};

export async function cleanupDevServiceWorkers({
  serviceWorker,
  cacheStorage,
  storage,
  reload,
}: CleanupDeps): Promise<void> {
  const [registrations, cacheKeys] = await Promise.all([
    serviceWorker.getRegistrations().catch((err) => {
      log.warn("Failed to enumerate service workers", { error: String(err) });
      return [] as ServiceWorkerRegistration[];
    }),
    cacheStorage?.keys().catch((err) => {
      log.warn("Failed to enumerate cache storage", { error: String(err) });
      return [] as string[];
    }) ?? Promise.resolve([] as string[]),
  ]);

  const relevantCacheKeys = cacheKeys.filter((key) => key.startsWith("verifymzansi-"));
  const hadClientState =
    registrations.length > 0 || relevantCacheKeys.length > 0 || serviceWorker.controller !== null;

  await Promise.allSettled(
    registrations.map((registration) =>
      registration.unregister().catch((err) => {
        log.warn("Unregistration failed", { error: String(err) });
        return false;
      })
    )
  );

  if (cacheStorage && relevantCacheKeys.length > 0) {
    await Promise.allSettled(
      relevantCacheKeys.map((key) =>
        cacheStorage.delete(key).catch((err) => {
          log.warn("Cache deletion failed", { error: String(err), key });
          return false;
        })
      )
    );
  }

  const cleanupAttempted = storage.getItem(DEV_SW_CLEANUP_SESSION_KEY) === "1";
  if (hadClientState && !cleanupAttempted) {
    storage.setItem(DEV_SW_CLEANUP_SESSION_KEY, "1");
    reload();
    return;
  }

  if (cleanupAttempted) {
    storage.removeItem(DEV_SW_CLEANUP_SESSION_KEY);
  }
}

/**
 * Registers the service worker on mount (production only).
 * Place this component in the root layout.
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (isPlaywrightTestMode()) {
      return;
    }

    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "production") {
        const register = () =>
          navigator.serviceWorker
            .register(`/sw.js?v=${SERVICE_WORKER_VERSION}`, { updateViaCache: "none" })
            .then((registration) => registration.update())
            .catch((err) => {
              log.warn("Registration failed", { error: String(err) });
            });
        // After the page has loaded, so the worker's download never competes
        // with the first render.
        if (document.readyState === "complete") {
          void register();
          return;
        }
        window.addEventListener("load", register, { once: true });
        return () => window.removeEventListener("load", register);
      } else {
        void cleanupDevServiceWorkers({
          serviceWorker: navigator.serviceWorker,
          cacheStorage: typeof caches !== "undefined" ? caches : undefined,
          storage: window.sessionStorage,
          reload: () => window.location.reload(),
        });
      }
    }
  }, []);

  return null;
}
