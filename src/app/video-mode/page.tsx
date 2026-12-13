import type { Metadata } from "next";
import { headers } from "next/headers";
import { getImageProps } from "next/image";
import { preload } from "react-dom";
import { VideoModeLoader } from "./loader";
import type { VideoModeStart } from "@/components/video-mode/use-video-mode-feed";
import { defaultBrowse, parseBrowse, type FeedBrowse } from "@/lib/feed/browse";
import { encodeRef, refKey } from "@/lib/feed/refs";
import { readPosition } from "@/lib/feed/video-mode";
import { foundationBrowseSequence, foundationFeedSlides } from "@/lib/foundation/feed-read";
import { checkPublicReadLimit } from "@/lib/utils/rate-limit";

export const metadata: Metadata = {
  title: "Video mode",
  description: "Browse VerifyMzansi posts one full-screen video or photo at a time.",
  robots: { index: false, follow: false },
};

/** Longer than this, the page goes out without it and the viewer loads the feed itself. */
const FIRST_POST_TIMEOUT_MS = 1_500;

/** The same per-visitor limit as the viewer's own browse request (/api/feed/browse). */
async function firstPostAllowed(): Promise<boolean> {
  const request = new Request("https://verifymzansi.local/video-mode", {
    headers: await headers(),
  });
  return !checkPublicReadLimit(request, "feed:browse", 30).limited;
}

/**
 * The first post of a fresh visit, read with the page (launch checklist item
 * 42): the viewer shows it without waiting for its own two requests, and its
 * picture (a photo, or a video's cover) starts loading with the page. Null
 * when it cannot be read in time or the visitor is over the limit: the viewer
 * then loads the feed itself, as before.
 */
async function firstPost(browse: FeedBrowse): Promise<VideoModeStart | null> {
  if (!(await firstPostAllowed())) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), FIRST_POST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([readFirstPost(browse), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function readFirstPost(browse: FeedBrowse): Promise<VideoModeStart | null> {
  try {
    const sequence = await foundationBrowseSequence(browse);
    const first = sequence.refs[0];
    const slide = first ? ((await foundationFeedSlides([first])).get(refKey(first)) ?? null) : null;
    return {
      refs: sequence.refs.map(encodeRef),
      terminal: sequence.exhausted ? "exhausted" : "session_limit",
      slide,
    };
  } catch {
    return null;
  }
}

/** Starts the first post's picture with the page, at the sizes Video mode shows it. */
function preloadFirstPicture(start: VideoModeStart | null) {
  const item = start?.slide?.media[0];
  const src = item?.kind === "photo" ? item.url : item?.poster;
  if (!src) return;
  // The same props as the full-screen picture (video-mode-media.tsx), so the
  // browser reuses this download.
  const { props } = getImageProps({ src, alt: "", fill: true, sizes: "100vw" });
  preload(props.src, {
    as: "image",
    fetchPriority: "high",
    ...(props.srcSet ? { imageSrcSet: props.srcSet, imageSizes: props.sizes } : {}),
  });
}

/**
 * /video-mode?v=market&province=…: phones and tablets browse one post at a
 * time. Invalid filters fall back to the remembered section rather than an
 * error; desktops are sent to the matching list by the loader.
 */
export default async function VideoModePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") search.set(key, value);
  }
  const browse = search.has("v") ? parseBrowse(search) : null;
  // A refresh or Back resumes where the visitor was; a fresh visit (including
  // bare /video-mode, which defaults to Market) preloads the first post and
  // its picture on the server so mobile LCP does not wait for client hydration.
  const position = readPosition(search);
  const startBrowse = browse ?? defaultBrowse("market");
  const start = !position.ctx && !position.post ? await firstPost(startBrowse) : null;
  preloadFirstPicture(start);

  return <VideoModeLoader browse={browse} start={start} startVertical={startBrowse.vertical} />;
}
