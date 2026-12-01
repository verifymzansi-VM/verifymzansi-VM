"use client";

import { useSyncExternalStore } from "react";
import {
  isLightCopyUrl,
  lightCopyUrl,
  prefersLightCopy,
  type ConnectionHint,
} from "@/lib/media/video-copies";

/**
 * Which file a posted video plays (video plan, phase 3): the light copy on
 * mobile data, HD on Wi-Fi and desktops, until the visitor presses HD. The
 * choice holds for every video on the page and for the rest of the visit.
 *
 * A video whose light copy does not exist yet (just posted, or a copy that
 * failed) plays in HD: the light copy's load error switches it back, here,
 * for every player at once.
 */
type Choice = "light" | "hd";
const STORAGE_KEY = "vm-video-quality";
let chosen: Choice | null = null;
const missingCopies = new Set<string>();
const listeners = new Set<() => void>();
/** 0 is the server's (and hydration's) snapshot; the browser starts at 1. */
let version = 1;

function changed() {
  version++;
  for (const listener of listeners) listener();
}

function readStoredChoice(): Choice | null {
  try {
    const value = window.sessionStorage.getItem(STORAGE_KEY);
    return value === "light" || value === "hd" ? value : null;
  } catch {
    return null;
  }
}

function automaticChoice(): Choice {
  const connection = (navigator as Navigator & { connection?: ConnectionHint }).connection;
  const phone =
    typeof window.matchMedia === "function" && window.matchMedia("(max-width: 767px)").matches;
  return prefersLightCopy(connection, phone) ? "light" : "hd";
}

/** A light copy failed to load: its video plays in HD from now on. */
function onMediaError(event: Event) {
  const video = event.target;
  if (!(video instanceof HTMLVideoElement)) return;
  const url = video.currentSrc || video.src;
  if (isLightCopyUrl(url) && !missingCopies.has(url)) {
    missingCopies.add(url);
    changed();
  }
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) document.addEventListener("error", onMediaError, true);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) document.removeEventListener("error", onMediaError, true);
  };
}

const getVersion = () => version;
const getServerVersion = () => 0;

/** Sets the choice for every video on the page (the HD button). */
export function chooseVideoQuality(choice: Choice) {
  chosen = choice;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Kept for this page only.
  }
  changed();
}

/**
 * The address to play for `url` and whether the HD choice applies to it. On
 * the server and the first render it is `url` (HD), so pages hydrate as they
 * were rendered; the light copy is chosen right after.
 */
export function useVideoSource(url: string | undefined): {
  src: string | undefined;
  /** True when this video has a light copy to choose from. */
  canChoose: boolean;
  hd: boolean;
} {
  const current = useSyncExternalStore(subscribe, getVersion, getServerVersion);
  const light = lightCopyUrl(url);
  if (!url || !light || missingCopies.has(light)) return { src: url, canChoose: false, hd: true };
  if (current === 0) return { src: url, canChoose: true, hd: true };
  chosen ??= readStoredChoice() ?? automaticChoice();
  return chosen === "light"
    ? { src: light, canChoose: true, hd: false }
    : { src: url, canChoose: true, hd: true };
}
