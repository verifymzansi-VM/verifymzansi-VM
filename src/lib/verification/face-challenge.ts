import { SELFIE_LINES, type SelfieCue } from "./selfie-cue";

/** Browser challenge evidence only; never a server attestation or automatic approval. */
export type FaceChallenge = "blink" | "turn_left" | "turn_right";
export interface FaceFrame {
  faceCount: number;
  faceOk: boolean;
  /** A single face remains safely visible, even while it moves outside the capture guide. */
  trackingOk?: boolean;
  framingCue?: SelfieCue | null;
  eyesClosed: boolean;
  /** Nose offset divided by cheek width; independent of distance from camera. */
  yaw: number;
}

/** Longer than a natural blink, so only eyes closed on purpose count. */
const EYES_CLOSED_MS = 300;
/** After a mistake, time to hear "Let's start again" before the first move. */
const START_AGAIN_MS = 3_200;
/** Longer than a blink: outside the blink step, the person must be told to open their eyes. */
const SHUT_MS = 700;
/** One missed camera frame does not undo eyes already seen closed. */
const BRIEF_GAP_MS = 300;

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
  let wrongWay = false;
  let restarted = false;
  let restartSeenAt: number | null = null;
  let shutSince: number | null = null;

  function reset() {
    // Say so only when there was progress to lose.
    if (step > 0 || stage !== "centre") restarted = true;
    restartSeenAt = null;
    wrongWay = false;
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
      if (now - lostSince >= BRIEF_GAP_MS) actionSeen = false;
      closedSince = null;
      if (now - lostSince >= 1_200) reset();
    } else {
      lostSince = null;
    }
    if (valid && frame.eyesClosed) shutSince ??= now;
    else shutSince = null;
    const shut = shutSince !== null && now - shutSince >= SHUT_MS;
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
        if (restarted && frame.faceOk && !shut) restartSeenAt ??= now;
        const heard =
          !restarted || (restartSeenAt !== null && now - restartSeenAt >= START_AGAIN_MS);
        if (heldFrames >= 3 && heard) {
          restarted = false;
          wrongWay = false;
          if (stage === "centre") {
            neutralSamples = neutralSamples.slice(-3);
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
        const towards = sequence[step] === "turn_left" ? relativeYaw : -relativeYaw;
        const turned = towards > 0.14;
        const turnedAway = towards < -0.14;
        // Counts up while turned the right way and down while turned the wrong way.
        heldFrames = turned
          ? Math.max(heldFrames, 0) + 1
          : turnedAway
            ? Math.min(heldFrames, 0) - 1
            : 0;
        if (heldFrames <= -3) wrongWay = true;
        else if (turned) wrongWay = false;
        if (heldFrames >= 3) {
          stage = "return";
          heldFrames = 0;
        }
      }
    }

    const passed = stage === "passed";
    const framing = frame.framingCue ?? "face-in-oval";
    let cue: SelfieCue | null = restarted ? "start-again" : "look-straight";
    if (!valid)
      cue = frame.faceCount > 1 ? "one-person" : frame.faceCount === 0 ? "face-in-oval" : framing;
    else if (!frame.faceOk && stage !== "action") cue = framing;
    else if (shut && stage !== "action") cue = "open-eyes";
    else if (passed) cue = centred ? null : "look-straight";
    else if (stage === "return") cue = "straight-again";
    else if (stage === "action") {
      if (sequence[step] === "blink") cue = actionSeen ? "open-eyes" : "close-eyes";
      else if (sequence[step] === "turn_left") cue = wrongWay ? "other-way-left" : "turn-left";
      else cue = wrongWay ? "other-way-right" : "turn-right";
    }

    return {
      phase: passed ? ("passed" as const) : valid ? ("challenge" as const) : ("ready" as const),
      challenge: sequence[Math.min(step, 1)],
      cue,
      instruction: cue ? SELFIE_LINES[cue] : "Hold still. Taking your photo automatically.",
      completedSteps: step,
      faceOk: valid && frame.faceOk,
      faceCount: frame.faceCount,
      livenessPassed: passed && centred,
      supported: true,
    };
  }
  return { update, reset };
}
