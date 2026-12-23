"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import Link from "next/link";

import {
  AlertTriangle,
  BookOpen,
  Camera,
  CheckCircle2,
  Circle,
  Flashlight,
  Glasses,
  IdCard,
  Loader2,
  RefreshCw,
  ScanFace,
  Smartphone,
  Sun,
  VideoOff,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useFaceLiveness } from "./use-face-liveness";
import { useSelfieVoice } from "./use-selfie-voice";
import { SELFIE_LINES, type SelfieCue } from "@/lib/verification/selfie-cue";
import { SelfieCameraDialog } from "./selfie-camera-dialog";
import { DocumentGuide, SelfieFaceGuide } from "./selfie-face-guide";
import {
  analyseFrame,
  cameraProblem,
  isInAppBrowser,
  isPhoneOrTablet,
  jpegWithoutMetadata,
  PHOTO_LIMITS,
  QUALITY_LIMITS,
  documentSample,
  scaledSize,
  shouldRetryWithPlainerSettings,
  type CameraProblem,
  type FrameQuality,
} from "./camera-capture-helpers";

interface CameraCaptureProps {
  onCapture: (file: File, meta?: CaptureMeta) => void;
  facingMode: "user" | "environment";
  disabled?: boolean;
  cameraStartTimeoutMs?: number;
  telemetryContext?: string;
  /**
   * When true, an in-browser active-liveness challenge (blink / head turn)
   * must be completed before the "Take Photo" button is enabled. Use for the
   * selfie step. If the model cannot load, the user can explicitly choose a
   * plain photo for manual review; it is never labelled as a passed check.
   */
  requireLiveness?: boolean;
  documentGuide?: boolean;
  /** The phone handoff uploads immediately on confirmation, so preview first. */
  confirmSelfie?: boolean;
  /** Clear the previous submission when a new capture starts. */
  onReset?: () => void;
  /**
   * Offered when this device's camera cannot be used: take the photos on a
   * phone instead. Not shown on a phone or tablet.
   */
  onContinueOnPhone?: () => void;
  /** Tells the page whether the ID photo is being checked (picture 01b). */
  onReviewChange?: (reviewing: boolean) => void;
  /**
   * Asks the server for a capture token when the camera starts; the photo
   * must be sent within 10 minutes of it. Null or an error stops the camera.
   */
  getCaptureToken?: () => Promise<string | null>;
}

export interface CaptureMeta {
  /** True when the in-browser liveness challenge was completed. */
  livenessPassed: boolean;
  /** The capture token issued when this camera started (getCaptureToken). */
  captureToken?: string;
}

type CameraState = "idle" | "streaming" | "review" | "captured" | "error";
const DEFAULT_CAMERA_START_TIMEOUT_MS = 15_000;
const PERMISSION_QUERY_TIMEOUT_MS = 1_000;
const HINT_INTERVAL_MS = 600;
/** How long someone tries the two moves before a plain photo is offered as well. */
const MOVES_HELP_AFTER_MS = 45_000;

interface PermissionLookupResult {
  state: PermissionState | null;
  supported: boolean;
  queryFailed: boolean;
}

type LegacyGetUserMedia = (
  constraints: MediaStreamConstraints,
  onSuccess: (stream: MediaStream) => void,
  onError: (error: unknown) => void
) => void;

type CameraNavigator = Navigator & {
  getUserMedia?: LegacyGetUserMedia;
  webkitGetUserMedia?: LegacyGetUserMedia;
  mozGetUserMedia?: LegacyGetUserMedia;
  msGetUserMedia?: LegacyGetUserMedia;
};

type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean };

function getCameraErrorName(error: unknown): string {
  if (error instanceof Error) {
    return error.name;
  }

  if (error && typeof error === "object" && "name" in error) {
    const name = (error as { name?: unknown }).name;
    return typeof name === "string" ? name : "";
  }

  return "";
}

function getCameraRequest():
  ((constraints: MediaStreamConstraints) => Promise<MediaStream>) | null {
  if (navigator.mediaDevices?.getUserMedia) {
    return (constraints) => navigator.mediaDevices.getUserMedia(constraints);
  }

  const cameraNavigator = navigator as CameraNavigator;
  const legacyGetUserMedia =
    cameraNavigator.getUserMedia ??
    cameraNavigator.webkitGetUserMedia ??
    cameraNavigator.mozGetUserMedia ??
    cameraNavigator.msGetUserMedia;

  if (!legacyGetUserMedia) {
    return null;
  }

  return (constraints) =>
    new Promise<MediaStream>((resolve, reject) => {
      legacyGetUserMedia.call(navigator, constraints, resolve, reject);
    });
}

const PROBLEM_TEXT: Record<CameraProblem, (subject: string) => { title: string; body: string }> = {
  blocked: (subject) => ({
    title: "Your camera is blocked for VerifyMzansi.",
    body: `We need your camera to ${subject}. Photos from your gallery can't be used.`,
  }),
  none: (subject) => ({
    title: "We can't find a camera on this device.",
    body: `We need a camera to ${subject}. Continue on your phone, or try again.`,
  }),
  busy: () => ({
    title: "Your camera didn't start.",
    body: "Close other apps or tabs using the camera, then try again.",
  }),
  failed: () => ({
    title: "We couldn't start your camera.",
    body: "Please try again.",
  }),
};

const BLOCKED_STEPS = [
  {
    title: "Android (Chrome)",
    text: "Tap the icon left of the web address, then Permissions, then Camera: Allow.",
  },
  {
    title: "iPhone (Safari)",
    text: "Tap “aA” in the address bar, then Website Settings, then Camera: Allow.",
  },
  {
    title: "Inside WhatsApp, Facebook or Instagram",
    text: "Open this page in Chrome or Safari instead: tap ⋮ or the share icon, then “Open in browser”.",
  },
];

export function CameraCapture({
  onCapture,
  facingMode,
  disabled = false,
  cameraStartTimeoutMs = DEFAULT_CAMERA_START_TIMEOUT_MS,
  telemetryContext,
  requireLiveness = false,
  documentGuide = false,
  confirmSelfie = false,
  onReset,
  onContinueOnPhone,
  onReviewChange,
  getCaptureToken,
}: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const sessionRef = useRef(0);
  const startingRef = useRef(false);
  const capturingRef = useRef(false);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const streamContainerRef = useRef<HTMLDivElement>(null);
  const takePhotoButtonRef = useRef<HTMLButtonElement>(null);
  const reviewFileRef = useRef<{ file: File; meta: CaptureMeta } | null>(null);
  const captureTokenRef = useRef<string | null>(null);
  const [state, setState] = useState<CameraState>("idle");
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  // A message other than the problem's own title and text (an interruption).
  const [customMessage, setCustomMessage] = useState<string | null>(null);
  const [capturedUrl, setCapturedUrl] = useState<string>("");
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [documentFormat, setDocumentFormat] = useState<"card" | "book">("card");
  const [manualCapture, setManualCapture] = useState(false);
  const [movesHelp, setMovesHelp] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureError, setCaptureError] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [photoQuality, setPhotoQuality] = useState<FrameQuality | null>(null);
  const [inAppBrowser, setInAppBrowser] = useState(false);
  const [onPhone, setOnPhone] = useState(true);

  const {
    status: livenessStatus,
    start: startLiveness,
    stop: stopLiveness,
    reset: resetLiveness,
    canCapture: canCaptureLiveFrame,
  } = useFaceLiveness();

  // Read the browser once after mounting (not during render, so the server
  // and the first client render match).
  useEffect(() => {
    queueMicrotask(() => {
      setInAppBrowser(isInAppBrowser(navigator.userAgent));
      setOnPhone(isPhoneOrTablet(navigator.userAgent));
    });
  }, []);

  useEffect(() => {
    onReviewChange?.(state === "review");
  }, [state, onReviewChange]);

  // A failed model load requires an explicit manual-review choice.
  const livenessActive = requireLiveness && livenessStatus.supported && !manualCapture;
  const captureAllowed = !requireLiveness || livenessStatus.livenessPassed || manualCapture;
  const checkingMoves =
    state === "streaming" && livenessActive && livenessStatus.phase !== "loading";
  let spokenCue: SelfieCue | null = null;
  if (requireLiveness && state === "streaming" && !isCapturing && !captureError) {
    if (manualCapture) spokenCue = "press-button";
    else if (!livenessStatus.supported) spokenCue = "check-screen";
    else if (checkingMoves) spokenCue = livenessStatus.cue;
  }
  const voice = useSelfieVoice(spokenCue);
  const { prepare: prepareVoice, begin: beginVoice, say: sayVoice, stop: stopVoice } = voice;
  useEffect(() => {
    if (requireLiveness) prepareVoice();
  }, [requireLiveness, prepareVoice]);
  // Glasses, one eye or a stiff neck can make the moves impossible to finish:
  // after a while, offer the photo for manual review instead of a dead end.
  useEffect(() => {
    if (!checkingMoves) return;
    const timer = window.setTimeout(() => setMovesHelp(true), MOVES_HELP_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [checkingMoves]);
  const subject = documentGuide ? "photograph your ID" : "take your selfie";
  const immersive = requireLiveness || documentGuide;
  const showPhoneOption = Boolean(onContinueOnPhone) && !onPhone;

  const reportCameraInitFailure = useCallback(
    (
      errorName: string,
      permissionState: PermissionState | null,
      permissionLookup?: PermissionLookupResult
    ) => {
      const uaData = (
        navigator as Navigator & {
          userAgentData?: { platform?: string; mobile?: boolean };
        }
      ).userAgentData;

      let topLevelFrame: boolean | "unknown" = "unknown";
      try {
        topLevelFrame = window.top === window.self;
      } catch {
        topLevelFrame = "unknown";
      }

      // Lazy-load Sentry so the monitoring SDK stays out of this page's
      // critical bundle; telemetry must never block the camera error screen.
      void import("@sentry/nextjs")
        .then((Sentry) => {
          Sentry.withScope((scope) => {
            scope.setTag("feature", "verification_camera");
            scope.setTag("camera_error", errorName || "unknown");
            scope.setContext("camera_init", {
              errorName: errorName || "unknown",
              permissionState: permissionState ?? "unknown",
              permissionApiSupported:
                permissionLookup?.supported ?? Boolean(navigator.permissions?.query),
              permissionQueryFailed: permissionLookup?.queryFailed ?? false,
              telemetryContext: telemetryContext ?? "unknown",
              facingMode,
              isSecureContext,
              topLevelFrame,
              inAppBrowser: isInAppBrowser(navigator.userAgent),
              mediaDevicesAvailable: Boolean(getCameraRequest()),
              platform: uaData?.platform ?? navigator.platform ?? "unknown",
              mobile: uaData?.mobile ?? isPhoneOrTablet(navigator.userAgent),
            });
            Sentry.captureMessage("camera_init_failed", "warning");
          });
        })
        .catch(() => {
          // Telemetry should never block the camera error screen.
        });
    },
    [facingMode, telemetryContext]
  );

  const getPermissionState = useCallback(async (): Promise<PermissionLookupResult> => {
    if (!navigator.permissions?.query) {
      return { state: null, supported: false, queryFailed: false };
    }

    try {
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(new Error("Camera permission lookup timed out."));
        }, PERMISSION_QUERY_TIMEOUT_MS);
      });
      const status = await Promise.race([
        navigator.permissions.query({ name: "camera" as PermissionName }),
        timeoutPromise,
      ]).finally(() => {
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
        }
      });
      return { state: status.state, supported: true, queryFailed: false };
    } catch {
      return { state: null, supported: true, queryFailed: true };
    }
  }, []);

  const getUserMediaWithTimeout = useCallback(
    (constraints: MediaStreamConstraints) => {
      return new Promise<MediaStream>((resolve, reject) => {
        const requestCamera = getCameraRequest();
        if (!requestCamera) {
          const unavailableError = new Error("Camera API is unavailable.");
          unavailableError.name = "MediaDevicesUnavailable";
          reject(unavailableError);
          return;
        }

        let settled = false;
        const timeoutHandle = setTimeout(() => {
          settled = true;
          const timeoutError = new Error("Camera start timed out.");
          timeoutError.name = "TimeoutError";
          reject(timeoutError);
        }, cameraStartTimeoutMs);

        let cameraPromise: Promise<MediaStream>;
        try {
          cameraPromise = requestCamera(constraints);
        } catch (error) {
          clearTimeout(timeoutHandle);
          settled = true;
          reject(error);
          return;
        }

        cameraPromise
          .then((stream) => {
            clearTimeout(timeoutHandle);
            if (settled) {
              // If timeout already rejected this attempt, immediately release
              // the late stream to avoid camera lock on the device.
              for (const track of stream.getTracks()) {
                track.stop();
              }
              return;
            }
            settled = true;
            resolve(stream);
          })
          .catch((error: unknown) => {
            clearTimeout(timeoutHandle);
            if (settled) return;
            settled = true;
            reject(error);
          });
      });
    },
    [cameraStartTimeoutMs]
  );

  const stopStream = useCallback(() => {
    stopVoice();
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setTorchAvailable(false);
    setTorchOn(false);
    setHint(null);
  }, [stopVoice]);

  const showProblem = useCallback((kind: CameraProblem, message?: string) => {
    setProblem(kind);
    setCustomMessage(message ?? null);
    setState("error");
  }, []);

  const startCamera = useCallback(async () => {
    if (startingRef.current || disabled) {
      return;
    }

    // Camera APIs need a secure connection and a current browser.
    if (!getCameraRequest()) {
      reportCameraInitFailure("MediaDevicesUnavailable", null);
      showProblem("none");
      return;
    }

    const session = ++sessionRef.current;
    startingRef.current = true;
    capturingRef.current = false;
    setIsCapturing(false);
    setCaptureError("");
    try {
      setIsStartingCamera(true);
      setState("idle");
      setCustomMessage(null);
      setProblem(null);
      setManualCapture(false);
      setMovesHelp(false);
      onReset?.();
      stopStream();
      resetLiveness();
      // Still inside the tap: phones only allow sound that a tap started.
      if (requireLiveness) beginVoice();

      // Try with full constraints first, then progressively relax (silently).
      let stream: MediaStream | null = null;
      // Keep the camera's native field of view. Requesting a portrait width/height
      // pair can make the browser crop a landscape sensor before we even preview it.
      const videoConstraints: MediaTrackConstraints & { resizeMode?: ConstrainDOMString } =
        requireLiveness
          ? { facingMode, width: { ideal: 1280 }, resizeMode: { ideal: "none" } }
          : documentGuide
            ? { facingMode: { ideal: facingMode }, width: { ideal: 1920 }, height: { ideal: 1080 } }
            : { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } };
      const constraintSets: MediaStreamConstraints[] = [
        { video: videoConstraints },
        { video: { facingMode } },
        { video: true },
      ];

      for (const constraints of constraintSets) {
        try {
          stream = await getUserMediaWithTimeout(constraints);
          if (session !== sessionRef.current) {
            stream.getTracks().forEach((track) => track.stop());
            return;
          }
          break;
        } catch (innerErr) {
          if (session !== sessionRef.current) return;
          const innerName = getCameraErrorName(innerErr);
          if (!shouldRetryWithPlainerSettings(innerName)) {
            throw innerErr;
          }
        }
      }

      if (!stream) {
        throw new DOMException("No compatible camera configuration found.", "NotFoundError");
      }

      // Closing the camera must stop the tracks even while the token is in flight.
      streamRef.current = stream;
      captureTokenRef.current = null;
      if (getCaptureToken) {
        let token: string | null = null;
        try {
          token = await getCaptureToken();
        } catch {
          token = null;
        }
        if (session !== sessionRef.current || !token) {
          if (session === sessionRef.current) {
            stopStream();
            showProblem("failed", "We couldn't prepare the camera. Please try again.");
          }
          return;
        }
        captureTokenRef.current = token;
      }
      const [track] = stream.getVideoTracks?.() ?? [];
      const capabilities = track?.getCapabilities?.() as TorchCapabilities | undefined;
      setTorchAvailable(Boolean(documentGuide && capabilities?.torch));
      setState("streaming");
    } catch (err) {
      if (session !== sessionRef.current) return;
      stopStream();
      stopLiveness();
      const name = getCameraErrorName(err);
      const permissionLookup =
        name === "NotAllowedError"
          ? await getPermissionState()
          : {
              state: null,
              supported: Boolean(navigator.permissions?.query),
              queryFailed: false,
            };
      if (session !== sessionRef.current) return;
      reportCameraInitFailure(
        name || "UnknownCameraError",
        permissionLookup.state,
        permissionLookup
      );
      showProblem(cameraProblem(name));
    } finally {
      if (session === sessionRef.current) {
        startingRef.current = false;
        setIsStartingCamera(false);
      }
    }
  }, [
    facingMode,
    requireLiveness,
    documentGuide,
    getPermissionState,
    getUserMediaWithTimeout,
    disabled,
    reportCameraInitFailure,
    stopStream,
    stopLiveness,
    resetLiveness,
    onReset,
    showProblem,
    getCaptureToken,
    beginVoice,
  ]);

  // Cleanup stream on unmount
  useEffect(() => {
    return () => {
      sessionRef.current += 1;
      startingRef.current = false;
      stopStream();
    };
  }, [stopStream]);

  const closeCamera = useCallback(() => {
    sessionRef.current += 1;
    captureTokenRef.current = null;
    startingRef.current = false;
    capturingRef.current = false;
    stopStream();
    resetLiveness();
    setIsStartingCamera(false);
    setIsCapturing(false);
    setState("idle");
  }, [stopStream, resetLiveness]);

  // Portal content mounts after the parent effects. Attach directly when the video mounts.
  const attachVideo = useCallback(
    (video: HTMLVideoElement | null) => {
      videoRef.current = video;
      if (!video || !streamRef.current) return;
      const session = sessionRef.current;
      video.srcObject = streamRef.current;
      void video.play().catch(() => {
        if (session !== sessionRef.current) return;
        stopStream();
        stopLiveness();
        showProblem("failed", "Camera playback was interrupted. Please try again.");
      });
      if (requireLiveness) void startLiveness(video);
    },
    [requireLiveness, startLiveness, stopStream, stopLiveness, showProblem]
  );

  useEffect(() => {
    if (state !== "streaming" && !isStartingCamera) return;
    const background = () => {
      if (document.hidden) closeCamera();
    };
    document.addEventListener("visibilitychange", background);
    const interrupt = () => {
      sessionRef.current += 1;
      stopStream();
      stopLiveness();
      setIsCapturing(false);
      capturingRef.current = false;
      showProblem("failed", "Camera was interrupted. Please try again.");
    };
    const tracks = streamRef.current?.getTracks() ?? [];
    tracks.forEach((track) => track.addEventListener?.("ended", interrupt));
    window.addEventListener("pagehide", closeCamera);
    return () => {
      tracks.forEach((track) => track.removeEventListener?.("ended", interrupt));
      document.removeEventListener("visibilitychange", background);
      window.removeEventListener("pagehide", closeCamera);
    };
  }, [state, isStartingCamera, closeCamera, stopStream, stopLiveness, showProblem]);

  const toggleTorch = useCallback(async () => {
    const [track] = streamRef.current?.getVideoTracks?.() ?? [];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchAvailable(false);
    }
  }, [torchOn]);

  // The document shutter lives in a portal. Focus it once video is attached.
  useEffect(() => {
    if (state !== "streaming" || requireLiveness) return;
    const frame = requestAnimationFrame(() => {
      if (!documentGuide) streamContainerRef.current?.scrollIntoView({ block: "start" });
      takePhotoButtonRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [state, requireLiveness, documentGuide]);

  const takePhoto = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || disabled || capturingRef.current || document.hidden) return;

    // Guard against capturing before the stream has produced a frame —
    // otherwise a blank 0x0 image would be uploaded as the "photo".
    if (video.videoWidth === 0 || video.videoHeight === 0 || video.readyState < 2) {
      setCaptureError("The camera is still starting. Try again in a moment.");
      return;
    }

    // When liveness is active, only allow capture once the challenge passed.
    if (!captureAllowed || (livenessActive && !canCaptureLiveFrame())) {
      return;
    }

    // The saved photo: the camera's own pixels, long edge capped, as a JPEG
    // drawn on a canvas, without EXIF or location data.
    const { width, height } = scaledSize(
      video.videoWidth,
      video.videoHeight,
      documentGuide ? PHOTO_LIMITS.idLongEdge : PHOTO_LIMITS.selfieLongEdge
    );
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      setCaptureError("Could not prepare your photo. Close the camera and try again.");
      return;
    }

    const session = sessionRef.current;
    capturingRef.current = true;
    setIsCapturing(true);
    setCaptureError("");

    try {
      // Mirror only the preview. Save original camera pixels for ID comparison.
      ctx.drawImage(video, 0, 0, width, height);
      let quality: FrameQuality | null = null;
      if (documentGuide) {
        try {
          const sample = scaledSize(width, height, 320);
          const small = document.createElement("canvas");
          small.width = sample.width;
          small.height = sample.height;
          const smallCtx = small.getContext("2d", { willReadFrequently: true });
          smallCtx?.drawImage(canvas, 0, 0, sample.width, sample.height);
          const pixels = smallCtx?.getImageData(0, 0, sample.width, sample.height).data;
          quality = pixels ? analyseFrame(pixels, sample.width, sample.height) : null;
        } catch {
          quality = null;
        }
      }
      canvas.toBlob(
        async (encoded) => {
          const blob = encoded ? await jpegWithoutMetadata(encoded).catch(() => null) : null;
          if (session !== sessionRef.current) return;
          canvas.width = 0;
          capturingRef.current = false;
          setIsCapturing(false);
          if (!blob || blob.size === 0) {
            setCaptureError("Could not save your photo. Please try taking it again.");
            return;
          }
          const file = new File([blob], `capture-${Date.now()}.jpg`, {
            type: "image/jpeg",
          });
          const url = URL.createObjectURL(blob);
          setCapturedUrl(url);
          stopStream();
          stopLiveness();
          if (requireLiveness) sayVoice("photo-taken");
          const meta = {
            livenessPassed: requireLiveness && !manualCapture && livenessStatus.livenessPassed,
            captureToken: captureTokenRef.current ?? undefined,
          };
          if (documentGuide || confirmSelfie) {
            reviewFileRef.current = { file, meta };
            setPhotoQuality(quality);
            setState("review");
            return;
          }
          setState("captured");
          onCapture(file, meta);
        },
        "image/jpeg",
        PHOTO_LIMITS.jpegQuality
      );
    } catch {
      capturingRef.current = false;
      setIsCapturing(false);
      setCaptureError("Could not save your photo. Please try taking it again.");
    }
  }, [
    disabled,
    stopStream,
    stopLiveness,
    onCapture,
    requireLiveness,
    documentGuide,
    confirmSelfie,
    livenessStatus,
    captureAllowed,
    livenessActive,
    canCaptureLiveFrame,
    sayVoice,
    manualCapture,
  ]);

  const snapDocument = useEffectEvent(takePhoto);

  // Sample locally. Never auto-snap the same paused frame, a hidden tab or
  // an interrupted stream. The member still chooses whether to use the photo.
  useEffect(() => {
    if (state !== "streaming" || !documentGuide || disabled || captureError) return;
    const sample = document.createElement("canvas");
    const ctx = sample.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    let previous: Uint8ClampedArray | undefined;
    let steady = 0;
    let lastTime = -1;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (
        !video ||
        document.hidden ||
        video.readyState < 2 ||
        !video.videoWidth ||
        video.currentTime <= lastTime
      ) {
        previous = undefined;
        steady = 0;
        return;
      }
      lastTime = video.currentTime;
      const { width, height } = scaledSize(video.videoWidth, video.videoHeight, 200);
      if (sample.width !== width || sample.height !== height) {
        sample.width = width;
        sample.height = height;
        previous = undefined;
        steady = 0;
      }
      try {
        ctx.drawImage(video, 0, 0, width, height);
        const pixels = ctx.getImageData(0, 0, width, height).data;
        const result = documentSample(pixels, width, height, documentFormat, previous);
        previous = pixels;
        setHint(result.hint);
        steady = result.ready ? steady + 1 : 0;
        if (steady >= 2) snapDocument();
      } catch {
        previous = undefined;
        steady = 0;
      }
    }, HINT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [state, documentGuide, documentFormat, disabled, captureError]);

  // Capture while the fresh, centred frame is eligible; no race to reach a shutter.
  useEffect(() => {
    if (state !== "streaming" || !requireLiveness || !livenessStatus.livenessPassed || captureError)
      return;
    // takePhoto sets capture state; defer it past the synchronous effect body
    // to avoid a cascading render (react-hooks/set-state-in-effect).
    queueMicrotask(() => takePhoto());
  }, [state, requireLiveness, livenessStatus.livenessPassed, takePhoto, captureError]);

  const retake = useCallback(() => {
    if (capturedUrl) {
      URL.revokeObjectURL(capturedUrl);
      setCapturedUrl("");
    }
    reviewFileRef.current = null;
    setPhotoQuality(null);
    resetLiveness();
    void startCamera();
  }, [capturedUrl, startCamera, resetLiveness]);

  const usePhoto = useCallback(() => {
    const review = reviewFileRef.current;
    if (!review || disabled) return;
    reviewFileRef.current = null;
    setState("captured");
    onCapture(review.file, review.meta);
  }, [onCapture, disabled]);

  // Cleanup captured object URL
  useEffect(() => {
    return () => {
      if (capturedUrl) {
        URL.revokeObjectURL(capturedUrl);
      }
    };
  }, [capturedUrl]);

  if (state === "error") {
    const text = problem ? PROBLEM_TEXT[problem](subject) : null;
    return (
      <div className="space-y-4">
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-brand-gold-300/70 bg-brand-gold-50 p-3.5 text-sm leading-6 text-meaning-star dark:border-brand-gold-400/25 dark:bg-brand-gold-400/10"
        >
          <span
            aria-hidden="true"
            className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-gold-100 dark:bg-brand-gold-400/15"
          >
            <VideoOff className="h-4 w-4" />
          </span>
          <div className="min-w-0 space-y-1">
            {customMessage || !text ? (
              <p>{customMessage ?? "We couldn't start your camera. Please try again."}</p>
            ) : (
              <>
                <p className="font-semibold">{text.title}</p>
                <p>{text.body}</p>
              </>
            )}
          </div>
        </div>
        {problem === "blocked" && (
          <ul className="space-y-3">
            {(inAppBrowser
              ? [BLOCKED_STEPS[2], BLOCKED_STEPS[0], BLOCKED_STEPS[1]]
              : BLOCKED_STEPS
            ).map((item) => (
              <li key={item.title} className="rounded-2xl border border-border bg-card p-3.5">
                <p className="text-sm font-semibold text-foreground">{item.title}</p>
                <p className="mt-0.5 text-sm leading-6 text-muted-foreground">{item.text}</p>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col gap-2.5">
          <Button
            type="button"
            ref={openButtonRef}
            variant={problem === "none" && showPhoneOption ? "outline" : "trust-verified"}
            size="lg"
            onClick={() => void startCamera()}
            disabled={disabled || isStartingCamera}
            className={cn("w-full", problem === "none" && showPhoneOption && "order-2")}
          >
            {isStartingCamera ? (
              <Loader2
                className="h-4 w-4 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            {isStartingCamera ? "Trying..." : "Try the camera again"}
          </Button>
          {showPhoneOption && (
            <Button
              type="button"
              variant={problem === "none" ? "trust-verified" : "outline"}
              size="lg"
              onClick={onContinueOnPhone}
              disabled={disabled}
              className="w-full"
            >
              <Smartphone className="h-4 w-4" aria-hidden="true" />
              Continue on your phone
            </Button>
          )}
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          Still stuck? See{" "}
          <Link
            href="/help/verification"
            className="font-semibold text-foreground underline underline-offset-2"
          >
            verification help
          </Link>
          .
        </p>
      </div>
    );
  }

  if (state === "review" && capturedUrl) {
    const checks: { label: string; ok: boolean | null }[] = [
      { label: "All four corners in view", ok: null },
      {
        label: "Sharp enough to read",
        ok: photoQuality ? photoQuality.sharpness >= QUALITY_LIMITS.blurry : null,
      },
      {
        label: "No strong glare",
        ok: photoQuality ? photoQuality.glare <= QUALITY_LIMITS.glare : null,
      },
    ];
    return (
      <div className="space-y-3">
        <div className="relative overflow-hidden rounded-2xl border border-border bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={capturedUrl}
            alt={documentGuide ? "Your ID photo" : "Your selfie"}
            className="max-h-80 w-full object-contain"
          />
          <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-brand-green-600 px-2.5 py-1 text-xs font-semibold text-white shadow-sm">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Photo taken
          </span>
        </div>
        {documentGuide && (
          <ul className="space-y-1.5 text-sm">
            {checks.map(({ label, ok }) => (
              <li key={label} className="flex items-center gap-2 text-foreground">
                {ok === false ? (
                  <AlertTriangle
                    className="h-4 w-4 shrink-0 text-meaning-star"
                    aria-hidden="true"
                  />
                ) : ok ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-meaning-ok" aria-hidden="true" />
                ) : (
                  <Circle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                )}
                <span>
                  {ok === false
                    ? label === "Sharp enough to read"
                      ? "Looks blurry: retake it"
                      : "Strong glare: retake it"
                    : label}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm leading-5 text-muted-foreground">
          {documentGuide
            ? "Can you read your name and ID number in the photo? If not, retake it."
            : "Is your whole face clear? Use this photo to send your selfie for review."}
        </p>
        <div className="grid grid-cols-2 gap-2.5">
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={retake}
            ref={openButtonRef}
            disabled={disabled}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retake
          </Button>
          <Button
            type="button"
            variant="trust-verified"
            size="lg"
            onClick={usePhoto}
            disabled={disabled}
          >
            Use this photo
          </Button>
        </div>
      </div>
    );
  }

  if (state === "captured" && capturedUrl) {
    return (
      <div className="space-y-3">
        <div className="relative overflow-hidden rounded-2xl border border-border bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={capturedUrl} alt="Captured photo" className="max-h-80 w-full object-contain" />
          <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-brand-green-600 px-2.5 py-1 text-xs font-semibold text-white shadow-sm">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Photo captured
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={retake}
          ref={openButtonRef}
          disabled={disabled}
          className="h-11 w-full sm:w-auto"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Retake
        </Button>
      </div>
    );
  }

  const cameraContent = (
    <>
      {isStartingCamera && (
        <div
          className="col-span-2 flex flex-1 flex-col items-center justify-center gap-4 p-6"
          role="status"
        >
          <Loader2 className="h-8 w-8 animate-spin motion-reduce:animate-none" aria-hidden />
          <p className="text-center text-sm">
            Opening camera... Allow camera access when prompted.
          </p>
        </div>
      )}
      {state === "streaming" && (
        <>
          <div
            ref={streamContainerRef}
            className={
              immersive
                ? "relative min-h-[180px] flex-1 overflow-hidden bg-black [@media(max-height:500px)]:min-h-0 [@media(max-height:500px)]:h-full"
                : "relative scroll-mt-32 overflow-hidden rounded-2xl border border-border bg-black"
            }
          >
            <video
              ref={attachVideo}
              autoPlay
              playsInline
              muted
              className={`${immersive ? "absolute inset-0 h-full w-full object-contain" : "w-full"} ${facingMode === "user" ? "scale-x-[-1]" : ""}`}
            />
            {documentGuide && (
              <DocumentGuide
                videoRef={videoRef}
                format={documentFormat}
                steady={hint === "Hold steady"}
              />
            )}
            {requireLiveness && (
              <SelfieFaceGuide videoRef={videoRef} passed={livenessStatus.livenessPassed} />
            )}
          </div>
          <div
            className={
              immersive
                ? "shrink-0 space-y-3 bg-[#07130f] px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] [@media(max-height:500px)]:min-h-0 [@media(max-height:500px)]:overflow-y-auto"
                : "space-y-3"
            }
          >
            {documentGuide && (
              <p
                role="status"
                className="flex min-h-9 items-center justify-center gap-2 text-center font-semibold text-brand-green-200"
              >
                <IdCard className="h-5 w-5" aria-hidden />
                {hint ?? "Place your ID inside the frame"}
              </p>
            )}
            {livenessActive && (
              <div className="mx-auto max-w-md text-center">
                <div className="mb-3 flex justify-center gap-2" aria-hidden="true">
                  {[0, 1].map((step) => (
                    <span
                      key={step}
                      className={cn(
                        "h-1.5 w-16 rounded-full transition-colors duration-300",
                        livenessStatus.completedSteps > step ? "bg-brand-green-400" : "bg-white/20"
                      )}
                    />
                  ))}
                </div>
                <p className="text-xs font-semibold text-brand-green-300">
                  {livenessStatus.phase === "loading"
                    ? "Getting ready"
                    : `Movement ${Math.min((livenessStatus.completedSteps ?? 0) + 1, 2)} of 2`}
                </p>
                <p
                  className="mt-2 flex min-h-12 items-center justify-center gap-2 text-base font-medium"
                  role="status"
                  aria-live="polite"
                >
                  <ScanFace className="h-5 w-5 shrink-0" aria-hidden />
                  {livenessStatus.instruction}
                </p>
                <p className="mt-1 text-xs text-white/70">
                  Keep your face inside the oval in even light.
                </p>
                {movesHelp && (
                  <div className="mt-2 text-sm leading-6 text-white/80">
                    <p>Can&apos;t finish the moves? Take a plain photo for our team to check.</p>
                    <Button
                      type="button"
                      variant="outline"
                      className="mt-2 h-11 border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white"
                      disabled={disabled}
                      onClick={() => {
                        stopLiveness();
                        setManualCapture(true);
                      }}
                    >
                      Take a plain photo
                    </Button>
                  </div>
                )}
              </div>
            )}
            {requireLiveness && manualCapture && (
              <p role="status" className="text-center text-sm leading-6 text-white/80">
                {SELFIE_LINES["press-button"]} Our team will check your photo.
              </p>
            )}
            {requireLiveness && !livenessStatus.supported && (
              <div
                className="rounded-2xl border border-brand-gold-300/40 bg-brand-gold-400/10 p-3.5 text-xs leading-5 text-brand-gold-100"
                role="status"
              >
                <p>
                  The live face check could not run. Retry first, or take a photo for manual review.
                  A still photo alone cannot confirm it&apos;s really you live.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white"
                    disabled={disabled}
                    onClick={() => {
                      setManualCapture(false);
                      if (videoRef.current) void startLiveness(videoRef.current);
                    }}
                  >
                    Retry face check
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white"
                    disabled={disabled || manualCapture}
                    onClick={() => setManualCapture(true)}
                  >
                    Use manual review
                  </Button>
                </div>
              </div>
            )}
            {requireLiveness && (
              <button
                type="button"
                aria-pressed={voice.on}
                onClick={voice.toggle}
                className="mx-auto flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium text-white transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              >
                {voice.on ? (
                  <Volume2 className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <VolumeX className="h-5 w-5" aria-hidden="true" />
                )}
                {voice.on ? "Voice on" : "Voice off"}
              </button>
            )}
            <div
              className={cn(
                "mx-auto flex max-w-md gap-2.5",
                immersive && "relative w-full items-center justify-center py-1"
              )}
            >
              {torchAvailable && (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  aria-pressed={torchOn}
                  aria-label={torchOn ? "Turn the light off" : "Turn the light on"}
                  onClick={() => void toggleTorch()}
                  disabled={disabled}
                  className={cn(
                    "w-12 shrink-0 px-0 text-foreground",
                    immersive &&
                      "absolute left-6 top-1/2 h-12 -translate-y-1/2 rounded-full border-white/20 bg-white/10 text-white hover:bg-white/20 hover:text-white"
                  )}
                >
                  <Flashlight className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
              {immersive ? (
                // One big round shutter, as on a phone camera.
                <button
                  type="button"
                  ref={takePhotoButtonRef}
                  onClick={takePhoto}
                  disabled={disabled || !captureAllowed || isCapturing}
                  className="group flex h-[76px] w-[76px] shrink-0 items-center justify-center rounded-full border-4 border-white/90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-green-300 focus-visible:ring-offset-4 focus-visible:ring-offset-[#07130f] disabled:opacity-40"
                >
                  <span
                    aria-hidden="true"
                    className="flex h-[60px] w-[60px] items-center justify-center rounded-full bg-white transition-transform group-active:scale-90"
                  >
                    {isCapturing && (
                      <Loader2 className="h-6 w-6 animate-spin text-[#07130f] motion-reduce:animate-none" />
                    )}
                  </span>
                  <span className="sr-only">
                    {isCapturing
                      ? "Saving photo..."
                      : requireLiveness && !captureAllowed
                        ? "Complete quick face check"
                        : manualCapture
                          ? "Take photo for manual review"
                          : "Take photo"}
                  </span>
                </button>
              ) : (
                <Button
                  type="button"
                  ref={takePhotoButtonRef}
                  onClick={takePhoto}
                  disabled={disabled || !captureAllowed || isCapturing}
                  variant="trust-verified"
                  size="lg"
                  className="w-full"
                >
                  <Camera className="h-4 w-4" aria-hidden="true" />
                  {isCapturing
                    ? "Saving photo..."
                    : requireLiveness && !captureAllowed
                      ? "Complete quick face check"
                      : manualCapture
                        ? "Take photo for manual review"
                        : "Take photo"}
                </Button>
              )}
            </div>
            {documentGuide && (
              <p className="text-center text-xs leading-5 text-white/75">
                You can also take the photo yourself. Check it before sending.
              </p>
            )}
            {captureError && (
              <p
                role="alert"
                className={cn(
                  "text-center text-sm",
                  immersive ? "text-brand-red-300" : "text-destructive"
                )}
              >
                {captureError}
              </p>
            )}
          </div>
        </>
      )}
    </>
  );

  return (
    <div className="space-y-3">
      {documentGuide && state === "idle" && !isStartingCamera && (
        <fieldset className="space-y-2" disabled={disabled}>
          <legend className="mb-2 text-sm font-medium text-foreground">
            Which ID do you have?
          </legend>
          <div className="grid grid-cols-2 gap-3">
            {(["card", "book"] as const).map((format) => (
              <Button
                key={format}
                type="button"
                variant="ghost"
                aria-pressed={documentFormat === format}
                onClick={() => setDocumentFormat(format)}
                className={cn(
                  "h-auto min-h-28 flex-col gap-3 whitespace-normal rounded-2xl border p-3",
                  documentFormat === format
                    ? "border-brand-green-600 bg-brand-green-600/10 text-link hover:bg-brand-green-600/15"
                    : "text-muted-foreground"
                )}
              >
                {format === "card" ? (
                  <IdCard className="size-9!" aria-hidden />
                ) : (
                  <BookOpen className="size-9!" aria-hidden />
                )}
                {format === "card" ? "Smart ID card" : "Green ID book"}
              </Button>
            ))}
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {documentFormat === "card" ? "Photo side up." : "Open at the photo page."} Fit all four
            corners in the guide and avoid glare.
          </p>
        </fieldset>
      )}
      {state === "idle" && inAppBrowser && (
        <p
          role="note"
          className="rounded-2xl border border-brand-gold-300/70 bg-brand-gold-50 p-3.5 text-xs leading-5 text-meaning-star dark:border-brand-gold-400/25 dark:bg-brand-gold-400/10"
        >
          You&apos;re inside an app such as WhatsApp, Facebook or Instagram, which may block the
          camera. If it doesn&apos;t open, open this page in Chrome or Safari: tap ⋮ or the share
          icon, then &ldquo;Open in browser&rdquo;.
        </p>
      )}
      {state === "idle" && (
        <div className="rounded-2xl bg-muted/40 p-4 sm:p-5">
          {requireLiveness ? (
            <ul className="mb-4 space-y-2.5 text-sm text-foreground">
              {[
                { icon: Sun, text: "Good, even light" },
                {
                  icon: Glasses,
                  text: "No sunglasses or hats",
                },
                { icon: ScanFace, text: "Follow two short moves. We snap the photo." },
                { icon: Volume2, text: "Turn your sound up to hear what to do" },
              ].map(({ icon: TipIcon, text }) => (
                <li key={text} className="flex items-start gap-2.5">
                  <TipIcon className="mt-0.5 h-4 w-4 shrink-0 text-link" aria-hidden="true" />
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="mb-4 flex items-center gap-3 text-sm text-muted-foreground">
              <span
                aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-card text-link"
              >
                {documentGuide ? <IdCard className="h-5 w-5" /> : <Camera className="h-5 w-5" />}
              </span>
              <span>
                {documentGuide
                  ? "Lay your ID flat in good light."
                  : "Use your camera to take the photo."}
              </span>
            </div>
          )}
          {showPhoneOption && (
            <div className="mb-3">
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="w-full"
                onClick={onContinueOnPhone}
                disabled={disabled || isStartingCamera}
              >
                <Smartphone aria-hidden className="h-5 w-5" />
                Continue on your phone
              </Button>
              <p className="mt-2 text-center text-xs text-muted-foreground">
                Scan a QR code or use this computer’s camera below.
              </p>
            </div>
          )}
          <Button
            type="button"
            ref={openButtonRef}
            variant="trust-verified"
            size="lg"
            onClick={() => void startCamera()}
            disabled={disabled || isStartingCamera}
            className="w-full"
          >
            {isStartingCamera ? (
              <Loader2
                className="h-4 w-4 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <Camera className="h-4 w-4" aria-hidden="true" />
            )}
            {isStartingCamera ? "Opening camera..." : "Open camera"}
          </Button>
        </div>
      )}

      {immersive && (state === "streaming" || isStartingCamera) ? (
        <SelfieCameraDialog
          documentTitle={
            documentGuide
              ? documentFormat === "card"
                ? "Front of your Smart ID"
                : "ID book photo page"
              : undefined
          }
          onClose={closeCamera}
          onRestoreFocus={() => openButtonRef.current?.focus()}
        >
          {cameraContent}
        </SelfieCameraDialog>
      ) : (
        cameraContent
      )}

      <canvas ref={canvasRef} className="hidden" />
    </div>
  );
}
