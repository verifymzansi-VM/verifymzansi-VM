import { useSyncExternalStore } from "react";

/**
 * Leaves browser full screen, so a dialog opened on the page (rendered outside
 * the full-screen element) is visible.
 */
export function leaveFullscreen() {
  if (typeof document === "undefined" || !document.fullscreenElement) return;
  document.exitFullscreen?.().catch(() => {
    // Safe to ignore: it fails only when full screen has already ended.
  });
}

/** Leaves full screen, or makes `target` full screen; else `fallback` (iPhone). False: nothing did. */
export async function toggleFullscreen(
  target: HTMLElement | null | undefined,
  fallback?: () => boolean
): Promise<boolean> {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (target?.requestFullscreen) await target.requestFullscreen();
    else return fallback?.() ?? false;
    return true;
  } catch {
    return false;
  }
}

/** iPhone: the video in the phone's own full-screen player, when it has one. */
export function phoneVideoFullscreen(video: HTMLVideoElement | null | undefined): boolean {
  const player = video as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
  player?.webkitEnterFullscreen?.();
  return Boolean(player?.webkitEnterFullscreen);
}

const onFullscreenChange = (change: () => void) => {
  document.addEventListener("fullscreenchange", change);
  return () => document.removeEventListener("fullscreenchange", change);
};

/** True while the page shows something full screen (for the button's label). */
export const useFullscreenActive = () =>
  useSyncExternalStore(
    onFullscreenChange,
    () => Boolean(document.fullscreenElement),
    () => false
  );
