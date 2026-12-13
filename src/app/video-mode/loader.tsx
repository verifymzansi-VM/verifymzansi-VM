"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { defaultBrowse, type FeedBrowse } from "@/lib/feed/browse";
import { listHrefForBrowse, readRememberedVertical } from "@/lib/feed/video-mode";
import { VIDEO_MODE_DESKTOP_QUERY } from "@/lib/feed/video-mode-keys";
import type { VideoModeStart } from "@/components/video-mode/use-video-mode-feed";

function BrandLoading() {
  return (
    <div
      className="fixed inset-0 z-50 bg-brand-green-950"
      role="status"
      aria-label="Loading Video mode"
    >
      <div className="mzansi-pattern pointer-events-none absolute inset-0 opacity-[0.09] invert" />
    </div>
  );
}

// Browser only: the viewer reads the address, storage and the screen before its first render.
const VideoModeViewer = dynamic(
  () =>
    import("@/components/video-mode/video-mode-viewer").then((module) => module.VideoModeViewer),
  { ssr: false, loading: BrandLoading }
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
  return desktop ? (
    <BrandLoading />
  ) : (
    <VideoModeViewer initialBrowse={initial} start={matchingStart} />
  );
}

const ClientViewer = dynamic(() => Promise.resolve(Viewer), { ssr: false, loading: BrandLoading });

export function VideoModeLoader({
  browse,
  start,
  startVertical,
}: {
  browse: FeedBrowse | null;
  start: VideoModeStart | null;
  startVertical?: FeedBrowse["vertical"];
}) {
  return <ClientViewer browse={browse} start={start} startVertical={startVertical} />;
}
