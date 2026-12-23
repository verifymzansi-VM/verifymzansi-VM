import type { SelfieCue } from "./selfie-cue";

/** Browser challenge evidence only; never a server attestation or automatic approval. */
export type FaceChallenge = "blink" | "turn_left" | "turn_right";
export interface FaceFrame {
  faceCount: number;
  faceOk: boolean;
  /** A single face remains safely visible, even while it moves outside the capture guide. */
  trackingOk?: boolean;
  framingInstruction?: string;
  framingCue?: SelfieCue | null;
  eyesClosed: boolean;
  /** Nose offset divided by cheek width; independent of distance from camera. */
  yaw: number;
}

/** Longer than a natural blink, so only eyes closed on purpose count. */
const EYES_CLOSED_MS = 300;

export function createFaceChallenge(random: number) {
  const turn: FaceChallenge = random < 0.5 ? "turn_left" : "turn_right";
  const sequence: FaceChallenge[] =
    random < 0.25 || random >= 0.75 ? ["blink", turn] : [turn, "blink"];
  let step = 0;
  let stage: "centre" | "action" | "return" | "passed" = "centre";
  let heldFrames = 0;
  let eyesWereOpen = false;
  let actionSeen = false;
  let closedSince: number | null = null;
  let startedAt = 0;
  let passedAt = 0;
  let lostSince: number | null = null;
  let neutralYaw = 0;
  let neutralSamples: number[] = [];

  function reset() {
    step = 0;
    stage = "centre";
    heldFrames = 0;
    eyesWereOpen = false;
    actionSeen = false;
    closedSince = null;
    startedAt = 0;
    passedAt = 0;
    lostSince = null;
    neutralYaw = 0;
    neutralSamples = [];
  }

  function update(frame: FaceFrame, now: number) {
    if (
      frame.faceCount > 1 ||
      (startedAt > 0 && now - startedAt > 45_000) ||
      (stage === "passed" && now - passedAt > 5_000)
    )
      reset();

    const valid = frame.faceCount === 1 && (frame.trackingOk ?? frame.faceOk);
    if (!valid) {
      // A turn can briefly hide landmarks. Pause without discarding completed
      // movements, but never accept an action across a missing observation.
      lostSince ??= now;
      heldFrames = 0;
      neutralSamples = [];
      actionSeen = false;
      closedSince = null;
      if (now - lostSince >= 1_200) reset();
    } else {
      lostSince = null;
    }
    const centred =
      valid &&
      frame.faceOk &&
      !frame.eyesClosed &&
      Math.abs(frame.yaw - neutralYaw) < (stage === "centre" ? 0.12 : 0.1);

    if (valid && stage !== "passed") {
      if (!startedAt) startedAt = now;
      if (stage === "centre" || stage === "return") {
        heldFrames = centred ? heldFrames + 1 : 0;
        if (stage === "centre") {
          neutralSamples = centred ? [...neutralSamples, frame.yaw] : [];
        }
        if (heldFrames >= 3) {
          if (stage === "centre") {
            neutralYaw = neutralSamples.reduce((sum, yaw) => sum + yaw, 0) / neutralSamples.length;
          }
          heldFrames = 0;
          if (stage === "return") step += 1;
          if (step === sequence.length) {
            stage = "passed";
            passedAt = now;
          } else {
            stage = "action";
            eyesWereOpen = true;
            actionSeen = false;
            closedSince = null;
          }
        }
      } else if (sequence[step] === "blink") {
        if (!frame.eyesClosed) closedSince = null;
        else if (eyesWereOpen) {
          closedSince ??= now;
          if (now - closedSince >= EYES_CLOSED_MS) actionSeen = true;
        }
        if (!frame.eyesClosed && actionSeen) {
          stage = "return";
          heldFrames = 0;
        }
      } else {
        // Camera pixels are unmirrored: turning to your left moves the nose right.
        const relativeYaw = frame.yaw - neutralYaw;
        const turned = sequence[step] === "turn_left" ? relativeYaw > 0.14 : relativeYaw < -0.14;
        heldFrames = turned ? heldFrames + 1 : 0;
        if (heldFrames >= 3) {
          stage = "return";
          heldFrames = 0;
        }
      }
    }

    const passed = stage === "passed";
    const say = (instruction: string, cue: SelfieCue | null) => ({ instruction, cue });
    const framing = (fallback: string) =>
      say(frame.framingInstruction || fallback, frame.framingCue ?? "face-in-oval");
    let guide = say("Look straight at the camera and hold still.", "look-straight");
    if (!valid)
      guide =
        frame.faceCount > 1
          ? say("Only one person may be in the frame.", "one-person")
          : frame.faceCount === 0
            ? say("Position your face in the oval.", "face-in-oval")
            : framing("Bring your whole face back into view.");
    else if (!frame.faceOk && (stage === "centre" || stage === "return" || passed))
      guide = framing("Centre your whole face inside the oval.");
    else if (passed)
      guide = frame.eyesClosed
        ? say("Open your eyes for the photo.", "open-eyes")
        : !centred
          ? say("Look straight at the camera again.", "look-straight")
          : say("Hold still. Taking your photo automatically.", null);
    else if (stage === "return")
      guide = say("Look straight at the camera again and hold still.", "straight-again");
    else if (stage === "action")
      guide =
        sequence[step] === "blink"
          ? actionSeen
            ? say("Now open your eyes.", "open-eyes")
            : say("Close both eyes for a second, then open them.", "close-eyes")
          : sequence[step] === "turn_left"
            ? say("Turn a little to your left. Keep both eyes visible.", "turn-left")
            : say("Turn a little to your right. Keep both eyes visible.", "turn-right");

    return {
      phase: passed ? ("passed" as const) : valid ? ("challenge" as const) : ("ready" as const),
      challenge: sequence[Math.min(step, 1)],
      ...guide,
      completedSteps: step,
      faceOk: valid && frame.faceOk,
      faceCount: frame.faceCount,
      livenessPassed: passed && centred,
      supported: true,
    };
  }
  return { update, reset };
}
