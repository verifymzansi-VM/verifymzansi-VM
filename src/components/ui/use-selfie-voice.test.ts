import { existsSync } from "node:fs";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SELFIE_CUES, type SelfieCue } from "@/lib/verification/selfie-cue";
import { useSelfieVoice } from "./use-selfie-voice";

const played: string[] = [];
class FakeAudio {
  static made = 0;
  src = "";
  paused = true;
  ended = false;
  constructor() {
    FakeAudio.made += 1;
  }
  play() {
    this.paused = false;
    played.push(this.src.replace("/audio/selfie-guide/", "").replace(".mp3", ""));
    return Promise.reject(new Error("blocked"));
  }
  pause() {
    this.paused = true;
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Audio", FakeAudio);
  window.localStorage.clear();
  played.length = 0;
  FakeAudio.made = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const setup = (cue: SelfieCue | null = null) =>
  renderHook(({ cue }: { cue: SelfieCue | null }) => useSelfieVoice(cue), {
    initialProps: { cue },
  });

describe("selfie voice", () => {
  it("has a clip for every instruction", () => {
    for (const cue of SELFIE_CUES)
      expect(existsSync(`public/audio/selfie-guide/${cue}.mp3`), cue).toBe(true);
  });

  it("starts in the tap and says each move at once, on one audio element", async () => {
    const { result, rerender } = setup();
    act(() => result.current.begin());
    expect(played).toEqual(["start"]);
    rerender({ cue: "close-eyes" });
    await wait(100);
    rerender({ cue: "open-eyes" });
    await wait(100);
    expect(played).toEqual(["start", "close-eyes", "open-eyes"]);
    expect(FakeAudio.made).toBe(1);
  });

  it("repeats an instruction that still applies, but not straight away", async () => {
    setup("turn-left");
    await wait(6_000);
    expect(played).toEqual(["turn-left"]);
    await wait(1_500);
    expect(played).toEqual(["turn-left", "turn-left"]);
  });

  it("does not chatter while position hints flicker", async () => {
    const { rerender } = setup("move-closer");
    for (let i = 0; i < 10; i++) {
      await wait(200);
      rerender({ cue: i % 2 ? "move-closer" : "face-in-oval" });
    }
    expect(played).toEqual([]);
    await wait(900);
    expect(played).toEqual(["move-closer"]);
  });

  it("stays quiet when turned off, and remembers it", async () => {
    const first = setup("turn-left");
    act(() => first.result.current.toggle());
    await wait(10_000);
    expect(played).toEqual([]);
    first.unmount();
    const second = setup();
    act(() => second.result.current.begin());
    expect(second.result.current.on).toBe(false);
    expect(played).toEqual([]);
  });
});
