/** The spoken selfie instructions. Each is a clip in public/audio/selfie-guide. */
export const SELFIE_CUES = [
  "start",
  "face-in-oval",
  "look-straight",
  "move-closer",
  "move-back",
  "one-person",
  "close-eyes",
  "open-eyes",
  "turn-left",
  "turn-right",
  "straight-again",
  "photo-taken",
] as const;
export type SelfieCue = (typeof SELFIE_CUES)[number];
