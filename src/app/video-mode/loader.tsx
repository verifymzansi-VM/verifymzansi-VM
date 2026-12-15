"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { defaultBrowse, type FeedBrowse } from "@/lib/feed/browse";
import { listHrefForBrowse, readRememberedVertical } from "@/lib/feed/video-mode";
import { VIDEO_MODE_DESKTOP_QUERY } from "@/lib/feed/video-mode-keys";
import type { VideoModeStart } from "@/components/video-mode/use-video-mode-feed";

const FirstPictureContext = createContext<string | null>(null);

function firstPictureOf(start: VideoModeStart | null): string | null {
  const item = start?.slide?.media[0];
  if (!item) return null;
  return item.kind === "photo" ? item.url : (item.poster ?? null);
}

export function BrandLoading({
  firstPicture,
  loadingFrame = false,
}: {
  firstPicture?: string | null;
  /** Route loading file: leave `id="main-content"` to the viewer that replaces it. */
  loadingFrame?: boolean;
}) {
  return (
    <div
      id={loadingFrame ? undefined : "main-content"}
      className="fixed inset-0 z-50 bg-brand-green-950"
      role="status"
      aria-label="Loading Video mode"
    >
      <div className="mzansi-pattern pointer-events-none absolute inset-0 opacity-[0.09] invert" />
      {/* Paint the server-preloaded first post cover immediately on phones while
          the interactive viewer chunk downloads so mobile LCP is never delayed. */}
      {firstPicture ? (
        <div className="absolute inset-0 bg-black lg:hidden">
          <Image
            src={firstPicture}
            alt=""
            fill
            sizes="100vw"
            priority
            fetchPriority="high"
            className="object-contain"
          />
        </div>
      ) : null}
    </div>
  );
}

function DynamicBrandLoading() {
  const firstPicture = useContext(FirstPictureContext);
  return <BrandLoading firstPicture={firstPicture} />;
}

// Browser only: the viewer reads the address, storage and the screen before its first render.
const VideoModeViewer = dynamic(
  () =>
    import("@/components/video-mode/video-mode-viewer").then((module) => module.VideoModeViewer),
  { ssr: false, loading: DynamicBrandLoading }
);

function Viewer({
  browse,
  start,
  startVertical,
}: {
  browse: FeedBrowse | null;
  start: VideoModeStart | null;
  startVertical?: FeedBrowse["vertical"];
}) {
  const router = useRouter();
  // Without a section in the address, open the one used last (Market at first).
  const [initial] = useState(() => browse ?? defaultBrowse(readRememberedVertical()));
  // Desktops keep the lists and the desktop post viewer: go there before loading anything.
  const [desktop] = useState(() => window.matchMedia(VIDEO_MODE_DESKTOP_QUERY).matches);
  useEffect(() => {
    if (desktop) router.replace(listHrefForBrowse(initial));
  }, [desktop, initial, router]);
  // Reuse the server-preloaded first post whenever the opened vertical matches
  // what the server read (including bare /video-mode opening Market).
  const matchingStart =
    start && (browse || (startVertical && initial.vertical === startVertical)) ? start : null;
  if (desktop) return <BrandLoading />;
  return (
    <FirstPictureContext.Provider value={firstPictureOf(matchingStart)}>
      <VideoModeViewer initialBrowse={initial} start={matchingStart} />
    </FirstPictureContext.Provider>
  );
}

export function VideoModeLoader({
  browse,
  start,
  startVertical,
}: {
  browse: FeedBrowse | null;
  start: VideoModeStart | null;
  startVertical?: FeedBrowse["vertical"];
}) {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    queueMicrotask(() => setHydrated(true));
  }, []);
  if (!hydrated) {
    return <BrandLoading firstPicture={firstPictureOf(start)} />;
  }
  return <Viewer browse={browse} start={start} startVertical={startVertical} />;
}
