"use client";

import { useSyncExternalStore } from "react";
import {
  isLightCopyUrl,
  lightCopyUrl,
  prefersLightCopy,
  type ConnectionHint,
} from "@/lib/media/video-copies";
import { useVideoMuteStore } from "@/stores/video-mute-store";

/**
 * Which file a posted video plays (video plan, phase 3): the light copy on
 * mobile data, HD on Wi-Fi and desktops, until the visitor presses HD. The
 * choice holds for every video on the page and is remembered on this device.
 * Without a choice, a change of connection (where the browser reports it)
 * switches the file; a switch keeps each video's place and play state.
 *
 * A video whose light copy does not exist yet (just posted, or a copy that
 * failed) plays in HD: the light copy's load error switches it back, here,
 * for every player at once.
 */
type Choice = "light" | "hd";
type Connection = ConnectionHint & {
  addEventListener?: (type: "change", listener: () => void) => void;
  removeEventListener?: (type: "change", listener: () => void) => void;
};
const STORAGE_KEY = "vm-video-quality";
let chosen: Choice | null = null;
/** The visitor chose (now or on an earlier visit): connection changes leave it. */
let explicit = false;
const missingCopies = new Set<string>();
const listeners = new Set<() => void>();
/** 0 is the server's (and hydration's) snapshot; the browser starts at 1. */
let version = 1;
/** Where each playing video was when its file switched, by its stored key. */
const resumeAt = new Map<string, { time: number; playing: boolean }>();
let resumeTimer: ReturnType<typeof setTimeout> | undefined;

function changed() {
  version++;
  for (const listener of listeners) listener();
}

function readStoredChoice(): Choice | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === "light" || value === "hd" ? value : null;
  } catch {
    return null;
  }
}

function connectionOf(): Connection | undefined {
  return (navigator as Navigator & { connection?: Connection }).connection;
}

function automaticChoice(): Choice {
  const phone =
    typeof window.matchMedia === "function" && window.matchMedia("(max-width: 767px)").matches;
  return prefersLightCopy(connectionOf(), phone) ? "light" : "hd";
}

/** The stored video a player's address belongs to (its own, light or converted file). */
function videoKey(url: string): string | null {
  return /media\/([0-9a-f-]{36})/.exec(url)?.[1] ?? null;
}

/** Notes where each started video is, so its new file continues from there. */
function rememberPlayback() {
  resumeAt.clear();
  for (const video of document.querySelectorAll("video")) {
    const key = videoKey(video.currentSrc || video.src);
    if (key && video.currentTime > 0)
      resumeAt.set(key, { time: video.currentTime, playing: !video.paused });
  }
  clearTimeout(resumeTimer);
  // A video whose file did not change never loads again: forget it soon.
  resumeTimer = setTimeout(() => resumeAt.clear(), 10_000);
}

/** Switches every video to `next`, keeping each one's place and play state. */
function switchTo(next: Choice) {
  if (chosen === next) return;
  rememberPlayback();
  chosen = next;
  changed();
}

/** A video's new file is ready: it continues where the old one was. */
function onMetadata(event: Event) {
  const video = event.target;
  if (!(video instanceof HTMLVideoElement)) return;
  const key = videoKey(video.currentSrc || video.src);
  const resume = key ? resumeAt.get(key) : undefined;
  if (!key || !resume) return;
  resumeAt.delete(key);
  const maxTime =
    Number.isFinite(video.duration) && video.duration > 0
      ? Math.max(0, video.duration - 0.1)
      : null;
  video.currentTime = maxTime === null ? resume.time : Math.min(resume.time, maxTime);
  if (resume.playing) {
    void video.play().catch((error: unknown) => {
      // On iOS Safari / Android Chrome, loadedmetadata runs outside the HD button's
      // tap gesture; unmuted play() can reject with NotAllowedError. Fall back to
      // muted playback rather than freezing the video mid-watch.
      if (error instanceof DOMException && error.name === "NotAllowedError" && !video.muted) {
        video.muted = true;
        useVideoMuteStore.getState().setMuted(true);
        void video.play().catch(() => {});
      }
    });
  }
}

/** A light copy failed to load: its video plays in HD from now on. */
function onMediaError(event: Event) {
  const video = event.target;
  if (!(video instanceof HTMLVideoElement)) return;
  // Ignore aborted loads (e.g. fast scrolling or decoder release) so transient
  // cancellations never permanently disable the mobile light copy.
  if (video.error?.code === 1) return;
  if (!video.hasAttribute("src") && !video.currentSrc) return;
  const url = video.currentSrc || video.src;
  if (isLightCopyUrl(url) && !missingCopies.has(url)) {
    missingCopies.add(url);
    changed();
  }
}

/** Wi-Fi came or went (where the browser says): follow it unless the visitor chose. */
function onConnectionChange() {
  if (!explicit && chosen !== null) switchTo(automaticChoice());
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    document.addEventListener("error", onMediaError, true);
    document.addEventListener("loadedmetadata", onMetadata, true);
    connectionOf()?.addEventListener?.("change", onConnectionChange);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      document.removeEventListener("error", onMediaError, true);
      document.removeEventListener("loadedmetadata", onMetadata, true);
      connectionOf()?.removeEventListener?.("change", onConnectionChange);
    }
  };
}

/** The page-wide choice: the one stored on this device, else the connection's. */
function currentChoice(): Choice {
  if (chosen === null) {
    const stored = readStoredChoice();
    explicit = stored !== null;
    chosen = stored ?? automaticChoice();
  }
  return chosen;
}

const getVersion = () => version;
const getServerVersion = () => 0;

/** Sets the choice for every video on the page, and on this device (the HD button). */
export function chooseVideoQuality(choice: Choice) {
  explicit = true;
  try {
    window.localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Kept for this page only.
  }
  switchTo(choice);
}

/** True once client hydration has read the browser's connection/quality choice. */
export function useVideoSourceHydrated(): boolean {
  return useSyncExternalStore(subscribe, getVersion, getServerVersion) !== 0;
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
  return currentChoice() === "light"
    ? { src: light, canChoose: true, hd: false }
    : { src: url, canChoose: true, hd: true };
}
