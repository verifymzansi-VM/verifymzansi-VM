"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SELFIE_CUES, type SelfieCue } from "@/lib/verification/selfie-cue";

const STORAGE_KEY = "vm_selfie_voice";
/** An instruction is said again when it still applies after this long. */
const REPEAT_MS = 7_000;
/** Position hints flicker as a face moves: say one only once it has settled. */
const SETTLE_MS = 700;
const TICK_MS = 100;
/** Longer than any clip: a sound still loading after this no longer holds the rest. */
const LONGEST_CLIP_MS = 5_000;

/** Said without waiting for the camera to settle: the person is waiting for it,
 * and with their eyes closed they cannot read the screen. */
const URGENT: ReadonlySet<SelfieCue> = new Set([
  "close-eyes",
  "open-eyes",
  "turn-left",
  "turn-right",
  "other-way-left",
  "other-way-right",
  "start-again",
]);

const clipUrl = (cue: SelfieCue) => `/audio/selfie-guide/${cue}.mp3`;
/** Clips already on the device, kept for the visit so a retake loads nothing. */
const ready = new Map<SelfieCue, string>();
let loading = false;

/** Fetches the clips one by one, so that a slow connection does not delay an instruction. */
async function loadClips() {
  if (loading) return;
  loading = true;
  try {
    for (const cue of SELFIE_CUES) {
      if (ready.has(cue)) continue;
      const response = await fetch(clipUrl(cue));
      if (response.ok) ready.set(cue, URL.createObjectURL(await response.blob()));
    }
  } catch {
    // Each clip then loads when it is needed.
  } finally {
    loading = false;
  }
}

function readPreference() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

/**
 * Speaks the selfie instructions. The words on screen always carry the same
 * instruction, so a blocked or missing sound never stops the check.
 */
export function useSelfieVoice(cue: SelfieCue | null) {
  const [on, setOn] = useState(true);
  const onRef = useRef(true);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const spokenRef = useRef<{ cue: SelfieCue; at: number } | null>(null);

  const say = useCallback((next: SelfieCue) => {
    if (!onRef.current) return;
    // One element for every clip: iPhones only let a tapped element play later.
    const audio = (audioRef.current ??= new Audio());
    spokenRef.current = { cue: next, at: Date.now() };
    audio.src = ready.get(next) ?? clipUrl(next);
    void audio.play()?.catch(() => {});
  }, []);

  const stop = useCallback(() => {
    audioRef.current?.pause();
    spokenRef.current = null;
  }, []);

  /** Call before the camera opens, so that the clips are there when it does. */
  const prepare = useCallback(() => {
    if (readPreference()) void loadClips();
  }, []);

  /** Call inside the tap that opens the camera. */
  const begin = useCallback(() => {
    onRef.current = readPreference();
    setOn(onRef.current);
    say("start");
    if (onRef.current) void loadClips();
  }, [say]);

  const toggle = useCallback(() => {
    const next = !onRef.current;
    onRef.current = next;
    setOn(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "on" : "off");
    } catch {
      // The choice then lasts for this visit only.
    }
    if (!next) return stop();
    // Always inside the tap, so that phones let later instructions play.
    say(cue ?? "start");
    void loadClips();
  }, [cue, say, stop]);

  useEffect(() => {
    if (!cue || !on) return;
    const since = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const spoken = spokenRef.current;
      if (spoken?.cue === cue && now - spoken.at < REPEAT_MS) return;
      // One sentence at a time, never cut off. A clip still loading is not
      // speech: what the camera asks for now replaces it.
      const audio = audioRef.current;
      const speaking =
        audio !== null &&
        audio.currentTime > 0 &&
        !audio.paused &&
        !audio.ended &&
        now - (spoken?.at ?? 0) < LONGEST_CLIP_MS;
      if (speaking || (!URGENT.has(cue) && now - since < SETTLE_MS)) return;
      say(cue);
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [cue, on, say]);

  useEffect(() => stop, [stop]);

  return { on, toggle, prepare, begin, say, stop };
}
