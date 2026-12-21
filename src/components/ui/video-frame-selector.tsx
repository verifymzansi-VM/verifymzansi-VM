"use client";

import { PostVideo } from "@/components/ui/post-video";
import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { cn } from "@/lib/utils";
import { Camera, RotateCcw } from "lucide-react";
import { needsServerCover, SERVER_COVER_NOTE } from "@/lib/media/video-decode-client";
import { coverFrameSize, posterFileName, releaseVideoElement } from "@/lib/media/video-element";

interface VideoFrameSelectorProps {
  /** Video File to scrub for a poster frame. */
  file: File;
  /** Called when the user selects a frame (JPEG File). */
  onFrameSelect: (frame: File | null) => void;
  /**
   * Prepares the video for upload (resolves to the file that will be
   * uploaded). Frames come from the picked file at once; only when this
   * browser cannot show the picked file are they taken from the prepared one.
   */
  prepareVideo?: (file: File, onProgress: (percent: number) => void) => Promise<File>;
  /** Pick a frame by itself once the video loads (off when a cover is already set). */
  autoSelect?: boolean;
  /** Additional className for the outer wrapper. */
  className?: string;
}

/**
 * Interactive video frame scrubber.
 *
 * Displays a video timeline bar that the user can scrub to pick
 * a poster frame. The selected frame is captured as a JPEG File
 * via canvas, and a 9:16 card preview is rendered alongside.
 */
export function VideoFrameSelector({
  file: picked,
  onFrameSelect,
  prepareVideo,
  autoSelect = true,
  className,
}: VideoFrameSelectorProps) {
  // Frames come from the picked file. When this browser cannot show it (for
  // example HEVC in Chrome), they come from the prepared copy once it is ready.
  const [unplayable, setUnplayable] = useState<File | null>(null);
  const [prepared, setPrepared] = useState<{ picked: File; file: File } | null>(null);
  const [preparing, setPreparing] = useState<{ picked: File; percent: number } | null>(null);
  const waiting = !!prepareVideo && unplayable === picked;
  useEffect(() => {
    if (!prepareVideo || !waiting) return;
    let current = true;
    void prepareVideo(picked, (percent) => {
      if (current) setPreparing({ picked, percent });
    }).then(
      (file) => {
        if (current) setPrepared({ picked, file });
      },
      () => {
        // Stop waiting; the submit says why the video cannot go up.
        if (current) setPrepared({ picked, file: picked });
      }
    );
    return () => {
      current = false;
    };
  }, [picked, prepareVideo, waiting]);
  const file = !waiting ? picked : prepared?.picked === picked ? prepared.file : null;
  // This browser cannot show the video: the server makes its cover picture.
  if (needsServerCover(picked))
    return (
      <p
        role="status"
        className={cn("text-xs font-medium text-amber-700 dark:text-amber-300", className)}
      >
        {SERVER_COVER_NOTE}
      </p>
    );
  if (!file) {
    const percent = preparing?.picked === picked ? preparing.percent : 0;
    return (
      <p
        className={cn("flex items-center gap-2 text-sm text-muted-foreground", className)}
        role="status"
      >
        <Camera className="h-4 w-4" aria-hidden="true" />
        {`Preparing the video for its cover frame${percent > 0 ? ` (${percent}%)` : ""}…`}
      </p>
    );
  }
  return (
    <FrameScrubber
      key={`${file.name}:${file.size}:${file.lastModified}`}
      file={file}
      onFrameSelect={onFrameSelect}
      autoSelect={autoSelect}
      onUnplayable={file === picked && prepareVideo ? () => setUnplayable(picked) : undefined}
      className={className}
    />
  );
}

/** Where the cover frame is picked by itself: 1 s in, or the middle of a shorter clip. */
export function autoFrameTime(duration: number): number {
  return duration > 0 ? Math.min(1, duration / 2) : 0;
}

function FrameScrubber({
  file,
  onFrameSelect,
  autoSelect: autoSelectAtStart,
  onUnplayable,
  className,
}: {
  file: File;
  onFrameSelect: (frame: File | null) => void;
  autoSelect: boolean;
  /** This browser cannot show the file (an error, or a 0 x 0 picture). */
  onUnplayable?: () => void;
  className?: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewBlobUrlRef = useRef<string | null>(null);
  const captureSeqRef = useRef(0);
  const pendingDecodeCleanupRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);
  const fileKey = `${file.name}:${file.size}:${file.lastModified}`;
  // Decided when this video's frames first show, so a frame picked by itself
  // never replaces a cover the poster chose while the video was prepared.
  const [autoSelect] = useState(autoSelectAtStart);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewForKey, setPreviewForKey] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [autoSelectedForKey, setAutoSelectedForKey] = useState<string | null>(null);
  const videoUrl = useMemo(() => URL.createObjectURL(file), [file]);

  const revokePreviewBlobUrl = useCallback(() => {
    if (!previewBlobUrlRef.current) return;
    URL.revokeObjectURL(previewBlobUrlRef.current);
    previewBlobUrlRef.current = null;
  }, []);

  useEffect(() => {
    revokePreviewBlobUrl();
  }, [file, revokePreviewBlobUrl]);

  // Track mount lifetime and release decoder + object URLs on unmount.
  useEffect(() => {
    mountedRef.current = true;
    const video = videoRef.current;
    return () => {
      mountedRef.current = false;
      captureSeqRef.current += 1;
      pendingDecodeCleanupRef.current?.();
      pendingDecodeCleanupRef.current = null;
      releaseVideoElement(video);
      URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  useEffect(() => {
    return () => revokePreviewBlobUrl();
  }, [revokePreviewBlobUrl]);

  // Auto-select a frame 1 s in once metadata loads (the middle of a clip under
  // 2 s): phone clips often open on a dark or blurred first frame.
  const handleLoadedMetadata = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.videoWidth === 0 && onUnplayable) return onUnplayable();
    const safeDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    setDuration(safeDuration);
    if (autoSelect && autoSelectedForKey !== fileKey && safeDuration > 0) {
      const seekTarget = autoFrameTime(safeDuration);
      video.currentTime = seekTarget;
    }
  }, [autoSelect, autoSelectedForKey, fileKey, onUnplayable]);

  // Capture the frame when the user seeks or on initial auto-select
  const captureFrame = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.videoWidth === 0 || video.videoHeight === 0) return;

    const size = coverFrameSize(video.videoWidth, video.videoHeight);
    if (size.width === 0 || size.height === 0) return;
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    setCurrentTime(video.currentTime);

    const seq = ++captureSeqRef.current;
    // Export as JPEG File (ignore stale async toBlob callbacks from rapid scrubbing).
    canvas.toBlob(
      (blob) => {
        if (!blob || !mountedRef.current || seq !== captureSeqRef.current) return;
        revokePreviewBlobUrl();
        const blobUrl = URL.createObjectURL(blob);
        previewBlobUrlRef.current = blobUrl;
        setPreviewUrl(blobUrl);
        setPreviewForKey(fileKey);
        const posterFile = new File([blob], posterFileName(file.name), { type: "image/jpeg" });
        onFrameSelect(posterFile);
      },
      "image/jpeg",
      0.85
    );

    if (autoSelectedForKey !== fileKey) setAutoSelectedForKey(fileKey);
  }, [autoSelectedForKey, file.name, fileKey, onFrameSelect, revokePreviewBlobUrl]);

  // Handle seeked event (both user-initiated and auto). With preload="metadata" on iOS Safari,
  // seeked can fire while readyState is still HAVE_METADATA (1); wait briefly for loadeddata so
  // drawImage captures a decoded frame instead of a black box.
  const handleSeeked = useCallback(() => {
    pendingDecodeCleanupRef.current?.();
    pendingDecodeCleanupRef.current = null;
    const video = videoRef.current;
    if (!video) return;

    const finishCapture = () => {
      pendingDecodeCleanupRef.current = null;
      if (!mountedRef.current) return;
      captureFrame();
      setIsCapturing(false);
    };

    if (video.readyState === 1) {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        video.removeEventListener("loadeddata", done);
        finishCapture();
      };
      const timer = setTimeout(done, 500);
      video.addEventListener("loadeddata", done, { once: true });
      pendingDecodeCleanupRef.current = () => {
        settled = true;
        clearTimeout(timer);
        video.removeEventListener("loadeddata", done);
      };
      return;
    }

    finishCapture();
  }, [captureFrame]);

  // Handle scrub bar change
  const handleScrub = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video) return;
    const time = parseFloat(e.target.value);
    setIsCapturing(true);
    video.currentTime = time;
  }, []);

  // Auto-select (reset to 1s)
  const handleAutoSelect = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    setIsCapturing(true);
    video.currentTime = autoFrameTime(duration);
  }, [duration]);

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  return (
    <div className={cn("space-y-3", className)}>
      <p className="flex items-center gap-2 text-sm font-medium text-foreground">
        <Camera className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        Choose video cover frame
      </p>

      {/* Hidden video element for seeking */}
      <PostVideo
        ref={videoRef}
        src={videoUrl}
        preload="metadata"
        muted
        playsInline
        className="sr-only"
        onLoadedMetadata={handleLoadedMetadata}
        onError={onUnplayable}
        onSeeked={handleSeeked}
      />

      {/* Hidden canvas for frame capture */}
      <canvas ref={canvasRef} className="sr-only" />

      {/* Scrub bar */}
      {duration > 0 && (
        <div className="space-y-1.5">
          <input
            type="range"
            min={0}
            max={duration}
            step={0.1}
            value={currentTime}
            onChange={handleScrub}
            className="h-2 w-full cursor-pointer appearance-none rounded-full bg-muted accent-brand-green-600"
            aria-label="Scrub video timeline to select poster frame"
          />
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{formatTime(currentTime)}</span>
            <span>{formatTime(duration)}</span>
          </div>
        </div>
      )}

      {/* Preview + actions */}
      {previewUrl && previewForKey === fileKey && (
        <div className="flex items-start gap-3">
          {/* 9:16 card preview */}
          <div className="relative w-32 overflow-hidden rounded-xl border border-border">
            <div className="aspect-[9/16]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewUrl}
                alt="Selected video frame"
                className={cn(
                  "h-full w-full object-cover transition-opacity duration-200",
                  isCapturing && "opacity-50"
                )}
              />
            </div>
            <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/60 to-transparent px-2 py-1">
              <p className="text-[11px] font-medium text-white">Card preview</p>
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={handleAutoSelect}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-input bg-card px-3 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Auto-select
            </button>
            <p className="text-xs text-muted-foreground">Or drag the slider.</p>
          </div>
        </div>
      )}
    </div>
  );
}
