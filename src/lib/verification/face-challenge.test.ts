import { describe, expect, it } from "vitest";
import { createFaceChallenge, type FaceFrame } from "./face-challenge";
import { SELFIE_LINES } from "./selfie-cue";

const neutral: FaceFrame = { faceCount: 1, faceOk: true, yaw: 0, eyesClosed: false };
function session(random = 0.1) {
  const challenge = createFaceChallenge(random);
  let time = 100;
  const frame = (patch: Partial<FaceFrame> = {}, advance = 100) => {
    time += advance;
    return challenge.update({ ...neutral, ...patch }, time);
  };
  const centre = () => {
    frame();
    frame();
    return frame();
  };
  const blink = () => {
    for (let i = 0; i < 4; i++) frame({ eyesClosed: true });
    frame();
    return centre();
  };
  const turn = (yaw = 0.25) => {
    frame({ yaw });
    frame({ yaw });
    frame({ yaw });
    return centre();
  };
  return { frame, centre, blink, turn };
}

describe("browser face challenge", () => {
  it("never passes a stationary face", () => {
    const s = session();
    for (let i = 0; i < 500; i++) expect(s.frame().livenessPassed).toBe(false);
  });
  it.each([0.1, 0.3, 0.6, 0.9])("requires both movements and a neutral finish (%s)", (random) => {
    const s = session(random);
    const first = s.centre().challenge;
    const yaw = random < 0.5 ? 0.25 : -0.25;
    const halfway = first === "blink" ? s.blink() : s.turn(yaw);
    expect(halfway.livenessPassed).toBe(false);
    expect(halfway.completedSteps).toBe(1);
    const end = first === "blink" ? s.turn(yaw) : s.blink();
    expect(end.livenessPassed).toBe(true);
    expect(end.completedSteps).toBe(2);
  });
  it("does not accept a face already turned at the start", () => {
    const s = session(0.3);
    for (let i = 0; i < 20; i++) expect(s.frame({ yaw: 0.25 }).completedSteps).toBe(0);
  });
  it("rejects the wrong turn direction", () => {
    const s = session();
    s.centre();
    s.blink();
    expect(s.turn(-0.25).livenessPassed).toBe(false);
  });
  it.each([{ faceCount: 0 }, { faceOk: false, trackingOk: false }])(
    "blocks capture immediately and resets after sustained tracking loss: %s",
    (patch) => {
      const s = session();
      s.centre();
      s.blink();
      s.turn();
      expect(s.frame(patch).livenessPassed).toBe(false);
      expect(s.frame(patch, 1200).completedSteps).toBe(0);
      expect(s.centre().completedSteps).toBe(0);
    }
  );
  it("resets immediately when a second face appears", () => {
    const s = session();
    s.centre();
    s.blink();
    expect(s.frame({ faceCount: 2 }).completedSteps).toBe(0);
  });
  it("keeps the completed blink while the right turn moves outside the photo guide", () => {
    const s = session(0.9);
    s.centre();
    expect(s.blink().completedSteps).toBe(1);
    // The user's reported sequence: the face shifts during the requested turn.
    const turned = { yaw: -0.22, faceOk: false, trackingOk: true };
    expect(s.frame(turned).instruction).toMatch(/right/);
    expect(s.frame(turned).completedSteps).toBe(1);
    expect(s.frame(turned).livenessPassed).toBe(false);
    expect(s.centre()).toMatchObject({ completedSteps: 2, livenessPassed: true });
  });
  it("preserves progress through a brief lost landmark during the turn", () => {
    const s = session(0.9);
    s.centre();
    s.blink();
    expect(s.frame({ faceCount: 0 }).livenessPassed).toBe(false);
    expect(s.frame({ faceCount: 0 }, 500).completedSteps).toBe(1);
    expect(s.turn(-0.22).livenessPassed).toBe(true);
  });
  it("does not complete a blink across a gap in face tracking", () => {
    const s = session();
    s.centre();
    s.frame({ eyesClosed: true });
    s.frame({ faceCount: 0 });
    expect(s.centre().completedSteps).toBe(0);
    expect(s.blink().completedSteps).toBe(1);
  });
  it("requires centering after the turn, without asking for the blink again", () => {
    const s = session(0.9);
    s.centre();
    s.blink();
    for (let i = 0; i < 3; i++) s.frame({ yaw: -0.22, faceOk: false, trackingOk: true });
    for (let i = 0; i < 5; i++) {
      expect(s.frame({ faceOk: false, trackingOk: true })).toMatchObject({
        completedSteps: 1,
        livenessPassed: false,
      });
    }
    expect(s.centre().livenessPassed).toBe(true);
    expect(s.frame({ yaw: -0.13 }).livenessPassed).toBe(false);
    expect(s.frame().livenessPassed).toBe(true);
  });
  it("measures a small turn relative to the user's initial neutral pose", () => {
    const s = session(0.9);
    for (let i = 0; i < 3; i++) s.frame({ yaw: 0.06 });
    s.blink();
    for (let i = 0; i < 3; i++) s.frame({ yaw: -0.1 });
    expect(s.centre().livenessPassed).toBe(true);
  });
  it("expires a completed challenge after five seconds", () => {
    const s = session();
    s.centre();
    s.blink();
    s.turn();
    expect(s.frame({}, 5100).livenessPassed).toBe(false);
  });
  it("waits for open eyes without making a natural blink restart both movements", () => {
    const s = session();
    s.centre();
    s.blink();
    s.turn();
    expect(s.frame({ eyesClosed: true }).livenessPassed).toBe(false);
    expect(s.frame().livenessPassed).toBe(true);
  });
  it("ignores a natural blink and only counts eyes closed on purpose", () => {
    const s = session();
    s.centre();
    s.frame({ eyesClosed: true });
    s.frame({ eyesClosed: true });
    expect(s.centre()).toMatchObject({ completedSteps: 0, cue: "close-eyes" });
    expect(s.blink().completedSteps).toBe(1);
  });
  it("gives a spoken cue for every move, and says when to open the eyes", () => {
    const s = session();
    expect(s.frame().cue).toBe("look-straight");
    expect(s.centre().cue).toBe("close-eyes");
    for (let i = 0; i < 3; i++) expect(s.frame({ eyesClosed: true }).cue).toBe("close-eyes");
    expect(s.frame({ eyesClosed: true }).cue).toBe("open-eyes");
    expect(s.frame().cue).toBe("straight-again");
    expect(s.centre().cue).toBe("turn-left");
    expect(s.frame({ faceCount: 2 }).cue).toBe("one-person");
    expect(s.frame({ faceCount: 0 }).cue).toBe("face-in-oval");
    expect(s.frame({ faceOk: false, trackingOk: true, framingCue: "move-closer" }).cue).toBe(
      "move-closer"
    );
    expect(session(0.9).centre().cue).toBe("close-eyes");
    expect(session(0.6).centre().cue).toBe("turn-right");
  });
  it("expires partial progress after 45 seconds", () => {
    const s = session();
    s.centre();
    s.blink();
    expect(s.frame({}, 46_000).completedSteps).toBe(0);
  });
  it("shows exactly the words it speaks, whatever the person does", () => {
    const poses: Partial<FaceFrame>[] = [
      {},
      {},
      {},
      { eyesClosed: true },
      { yaw: 0.25 },
      { yaw: -0.25 },
      { faceCount: 0 },
      { faceCount: 2 },
      { faceOk: false, trackingOk: true, framingCue: "move-closer" },
      { faceOk: false, trackingOk: false, framingCue: "face-in-oval" },
    ];
    let seed = 7;
    const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (const random of [0.1, 0.3, 0.6, 0.9]) {
      const s = session(random);
      for (let i = 0; i < 400; i++) {
        const pose = poses[Math.floor(next() * poses.length)];
        for (let hold = 0; hold < 1 + next() * 6; hold++) {
          const { cue, instruction, livenessPassed } = s.frame(pose);
          if (cue) expect(instruction).toBe(SELFIE_LINES[cue]);
          else expect(livenessPassed).toBe(true);
        }
      }
    }
  });
  it.each([
    ["a second person", { faceCount: 2 }, 100],
    ["the face leaving", { faceCount: 0 }, 1300],
  ])("after %s, says it starts again and goes back to the first move", (_name, patch, gap) => {
    const s = session();
    s.centre();
    expect(s.blink()).toMatchObject({ completedSteps: 1, cue: "turn-left" });
    s.frame(patch);
    s.frame(patch, gap);
    // The line is heard in full before the first move is asked for.
    for (let i = 0; i < 30; i++)
      expect(s.frame()).toMatchObject({ completedSteps: 0, cue: "start-again" });
    for (let i = 0; i < 4; i++) s.frame();
    expect(s.frame().cue).toBe("close-eyes");
    expect(s.blink().completedSteps).toBe(1);
    expect(s.turn().livenessPassed).toBe(true);
  });
  it("says it starts again when time runs out, but not when nothing was done yet", () => {
    const s = session();
    s.centre();
    s.blink();
    expect(s.frame({}, 46_000).cue).toBe("start-again");
    const fresh = session();
    fresh.frame();
    fresh.frame({ faceCount: 2 });
    expect(fresh.frame().cue).toBe("look-straight");
  });
  it.each([
    [0.3, 0.25, "turn-left", "other-way-left"],
    [0.6, -0.25, "turn-right", "other-way-right"],
  ])("corrects a turn to the wrong side (%s)", (random, yaw, right, wrong) => {
    const s = session(random);
    expect(s.centre().cue).toBe(right);
    s.frame({ yaw: -yaw });
    s.frame({ yaw: -yaw });
    expect(s.frame({ yaw: -yaw })).toMatchObject({ completedSteps: 0, cue: wrong });
    expect(s.frame()).toMatchObject({ completedSteps: 0, cue: wrong });
    expect(s.frame({ yaw }).cue).toBe(right);
    s.frame({ yaw });
    expect(s.frame({ yaw }).cue).toBe("straight-again");
    expect(s.centre().completedSteps).toBe(1);
  });
  it("waits again when the mistake happens a second time", () => {
    const s = session();
    s.centre();
    s.blink();
    s.frame({ faceCount: 2 });
    for (let i = 0; i < 10; i++) s.frame();
    s.frame({ faceCount: 2 }, 4_000);
    for (let i = 0; i < 30; i++) expect(s.frame().cue).toBe("start-again");
  });
  it("tells someone holding their eyes closed to open them, then starts again", () => {
    const s = session();
    s.centre();
    s.frame({ eyesClosed: true });
    s.frame({ faceCount: 2 });
    for (let i = 0; i < 10; i++) s.frame({ eyesClosed: true });
    expect(s.frame({ eyesClosed: true }).cue).toBe("open-eyes");
    expect(s.frame().cue).toBe("start-again");
  });
  it("does not ask for closed eyes again after one missed frame", () => {
    const s = session();
    s.centre();
    for (let i = 0; i < 5; i++) s.frame({ eyesClosed: true });
    s.frame({ faceCount: 0 });
    expect(s.frame({ eyesClosed: true }).cue).toBe("open-eyes");
    s.frame();
    expect(s.centre().completedSteps).toBe(1);
  });
  it("can be finished at two camera frames a second", () => {
    const s = session();
    const hold = (pose: Partial<FaceFrame>, frames: number) => {
      let last = s.frame(pose, 500);
      for (let i = 1; i < frames; i++) last = s.frame(pose, 500);
      return last;
    };
    hold({}, 3);
    hold({ eyesClosed: true }, 3);
    hold({}, 4);
    hold({ yaw: 0.25 }, 3);
    expect(hold({}, 3).livenessPassed).toBe(true);
  });
});
