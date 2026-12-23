"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SelfieCue } from "@/lib/verification/selfie-cue";

const STORAGE_KEY = "vm_selfie_voice";
/** An instruction is said again when it still applies after this long. */
const REPEAT_MS = 7_000;
/** Position hints flicker as a face moves: say one only once it has settled. */
const SETTLE_MS = 700;
const TICK_MS = 100;
/** Longer than any clip: a sound still loading after this no longer holds the rest. */
const LONGEST_CLIP_MS = 5_000;

/** Said at once, over anything playing: the person is waiting for it, and with
 * their eyes closed they cannot read the screen. */
const URGENT: ReadonlySet<SelfieCue> = new Set([
  "close-eyes",
  "open-eyes",
  "turn-left",
  "turn-right",
  "other-way-left",
  "other-way-right",
  "straight-again",
  "start-again",
]);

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
    audio.src = `/audio/selfie-guide/${next}.mp3`;
    void audio.play()?.catch(() => {});
  }, []);

  const stop = useCallback(() => {
    audioRef.current?.pause();
    spokenRef.current = null;
  }, []);

  /** Call inside the tap that opens the camera. */
  const begin = useCallback(() => {
    onRef.current = readPreference();
    setOn(onRef.current);
    say("start");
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
    if (!next) stop();
    else if (cue) say(cue);
  }, [cue, say, stop]);

  useEffect(() => {
    if (!cue || !on) return;
    const since = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const spoken = spokenRef.current;
      if (spoken?.cue === cue && now - spoken.at < REPEAT_MS) return;
      const audio = audioRef.current;
      const speaking =
        Boolean(audio && !audio.paused && !audio.ended) &&
        now - (spoken?.at ?? 0) < LONGEST_CLIP_MS;
      // Let "close both eyes" finish before saying to open them.
      if (cue === "open-eyes" && spoken?.cue === "close-eyes" && speaking) return;
      if (!URGENT.has(cue) && (now - since < SETTLE_MS || speaking)) return;
      say(cue);
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [cue, on, say]);

  useEffect(() => stop, [stop]);

  return { on, toggle, begin, say, stop };
}
