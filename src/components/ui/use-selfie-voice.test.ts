import { existsSync } from "node:fs";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFaceChallenge, type FaceFrame } from "@/lib/verification/face-challenge";
import { SELFIE_CUES, type SelfieCue } from "@/lib/verification/selfie-cue";
import { useSelfieVoice } from "./use-selfie-voice";

const played: string[] = [];
class FakeAudio {
  static made = 0;
  static loadMs = 0;
  src = "";
  paused = true;
  startedAt = 0;
  get ended() {
    return this.currentTime >= 1;
  }
  get currentTime() {
    return Math.max(0, Date.now() - this.startedAt - FakeAudio.loadMs) / 1_000;
  }
  constructor() {
    FakeAudio.made += 1;
  }
  play() {
    this.paused = false;
    this.startedAt = Date.now();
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
  FakeAudio.loadMs = 0;
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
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
    await wait(1_000);
    rerender({ cue: "close-eyes" });
    await wait(100);
    rerender({ cue: "open-eyes" });
    await wait(500);
    // "Close both eyes" is heard in full first.
    expect(played).toEqual(["start", "close-eyes"]);
    await wait(500);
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
  // The real camera check drives the real voice, one camera frame every 100 ms.
  async function perform(random: number, poses: [Partial<FaceFrame>, number][]) {
    const challenge = createFaceChallenge(random);
    const { rerender } = setup();
    let passed = false;
    for (const [pose, frames] of poses)
      for (let i = 0; i < frames; i++) {
        const status = challenge.update(
          { faceCount: 1, faceOk: true, yaw: 0, eyesClosed: false, ...pose },
          Date.now()
        );
        passed = status.livenessPassed;
        rerender({ cue: status.cue });
        await wait(100);
      }
    return passed;
  }
  const shut = { eyesClosed: true };
  const left = { yaw: 0.25 };
  const right = { yaw: -0.25 };

  it.each<[string, number, [Partial<FaceFrame>, number][], string[]]>([
    [
      "eyes, then left",
      0.1,
      [
        [{}, 10],
        [shut, 10],
        [{}, 10],
        [left, 10],
        [{}, 5],
      ],
      ["close-eyes", "open-eyes", "turn-left", "straight-again"],
    ],
    [
      "right, then eyes",
      0.6,
      [
        [{}, 10],
        [right, 10],
        [{}, 10],
        [shut, 10],
        [{}, 5],
      ],
      ["turn-right", "straight-again", "close-eyes", "open-eyes"],
    ],
    [
      "the wrong side first",
      0.3,
      [
        [{}, 10],
        [right, 10],
        [{}, 5],
        [left, 10],
        [{}, 25],
        [shut, 15],
        [{}, 5],
      ],
      ["turn-left", "other-way-left", "turn-left", "straight-again", "close-eyes", "open-eyes"],
    ],
    [
      "someone else walks in, so it starts again",
      0.1,
      [
        [{}, 10],
        [shut, 10],
        [{}, 50],
        [{ faceCount: 2 }, 20],
        [{}, 45],
        [shut, 10],
        [{}, 10],
        [left, 10],
        [{}, 5],
      ],
      [
        "close-eyes",
        "open-eyes",
        "turn-left",
        "one-person",
        "start-again",
        "close-eyes",
        "open-eyes",
        "turn-left",
        "straight-again",
      ],
    ],
  ])("says each step in the order the camera asks: %s", async (_name, random, poses, expected) => {
    expect(await perform(random, poses)).toBe(true);
    // A move done too quickly for one frame may skip a repeat, never change the order.
    expect(played.filter((cue, i) => cue !== played[i - 1])).toEqual(expected);
  });

  it("says to open the eyes only once the camera has seen them closed", async () => {
    // Eyes stay open, apart from a natural blink: only the first line is repeated.
    await perform(0.1, [
      [{}, 30],
      [shut, 2],
      [{}, 60],
    ]);
    expect(new Set(played.filter((cue) => cue.includes("eyes")))).toEqual(new Set(["close-eyes"]));
    cleanup();
    played.length = 0;
    await perform(0.1, [
      [{}, 30],
      [shut, 30],
      [{}, 2],
    ]);
    expect(played).toEqual(["close-eyes", "open-eyes"]);
  });

  it("never says an instruction late: a clip still loading gives way to the current one", async () => {
    FakeAudio.loadMs = 3_000;
    const { rerender } = setup("close-eyes");
    await wait(500);
    rerender({ cue: "open-eyes" });
    await wait(200);
    expect(played).toEqual(["close-eyes", "open-eyes"]);
  });

  it("plays something in the tap that turns the voice on, so phones allow the rest", () => {
    window.localStorage.setItem("vm_selfie_voice", "off");
    const { result } = setup();
    act(() => result.current.begin());
    expect(played).toEqual([]);
    act(() => result.current.toggle());
    expect(played).toEqual(["start"]);
  });
});
