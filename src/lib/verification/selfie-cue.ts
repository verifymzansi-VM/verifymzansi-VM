/**
 * The selfie instructions. The same words are shown on screen and spoken from
 * public/audio/selfie-guide/<cue>.mp3, so changing a line means recording it again.
 */
export const SELFIE_LINES = {
  start: "Let's take your selfie. I'll tell you what to do.",
  "face-in-oval": "Put your whole face inside the oval.",
  "look-straight": "Look straight at the camera, and hold still.",
  "move-closer": "Move a little closer.",
  "move-back": "Move back a little.",
  "one-person": "Only one person in the picture, please.",
  "close-eyes": "Close both eyes for a second, then open them.",
  "open-eyes": "Now open your eyes.",
  "turn-left": "Turn your head a little to your left.",
  "turn-right": "Turn your head a little to your right.",
  "other-way-left": "Not that side. Turn your head to your left.",
  "other-way-right": "Not that side. Turn your head to your right.",
  "straight-again": "Good. Now look straight at the camera again.",
  "start-again": "Let's start again. Look straight at the camera.",
  "press-button": "Look straight at the camera, then press the round button.",
  "check-screen": "The face check could not run. Please read your screen.",
  "photo-taken": "Your photo is taken. Check it, then send it.",
} as const;
export type SelfieCue = keyof typeof SELFIE_LINES;
export const SELFIE_CUES = Object.keys(SELFIE_LINES) as SelfieCue[];
