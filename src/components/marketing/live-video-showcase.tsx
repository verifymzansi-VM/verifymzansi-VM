import { Suspense } from "react";
import { connection } from "next/server";
import { LivePostCard } from "@/components/showrooms/live-post-card";
import type { CarouselItem } from "@/components/showrooms/showroom-card-carousel";
import { loadShowroomItems } from "@/lib/showroom/feed";
import { VideoShowcase } from "./video-showcase";

/** At most this many video posts take turns on the advertise page. */
const MAX_VIDEOS = 8;

/** Takes one from each list in turn, so the three areas alternate. */
function interleave(lists: CarouselItem[][]): CarouselItem[] {
  const out: CarouselItem[] = [];
  const longest = Math.max(0, ...lists.map((list) => list.length));
  for (let i = 0; i < longest; i += 1) {
    for (const list of lists) {
      const item = list[i];
      if (item) out.push(item);
    }
  }
  return out;
}

/** Live video posts from the three areas' showrooms (same fair rotation). */
export async function loadLiveVideoPosts(): Promise<CarouselItem[]> {
  const lists = await Promise.all(
    (["market", "business", "tourism"] as const).map((surface) => loadShowroomItems(surface))
  );
  const seen = new Set<string>();
  return interleave(lists.map((list) => list.filter((item) => item.mediaKind === "video")))
    .filter((item) => !seen.has(item.id) && Boolean(seen.add(item.id)))
    .slice(0, MAX_VIDEOS);
}

/** Cap showroom lookups so /advertise falls back cleanly instead of stalling SSR. */
const LIVE_VIDEOS_TIMEOUT_MS = 3_500;

async function LiveVideos() {
  await connection();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fallback = new Promise<CarouselItem[]>((resolve) => {
    timer = setTimeout(() => resolve([]), LIVE_VIDEOS_TIMEOUT_MS);
  });
  let videos: CarouselItem[] = [];
  try {
    videos = await Promise.race([loadLiveVideoPosts().catch(() => []), fallback]);
  } finally {
    clearTimeout(timer);
  }
  if (videos.length === 0) return <VideoShowcase />;
  return (
    <div className="mx-auto w-full max-w-[19rem]">
      <LivePostCard items={videos} />
      <p className="mt-3 min-h-[2rem] text-center text-xs leading-4 text-muted-foreground">
        Real video posts on VerifyMzansi. Pause or turn the sound on with the buttons on the card.
      </p>
    </div>
  );
}

/**
 * The advertise page's video example: real video posts taking turns, muted,
 * each to its end. Until they load, or when there are none, the illustrated
 * example shows instead.
 */
export function LiveVideoShowcase() {
  return (
    <Suspense fallback={<VideoShowcase />}>
      <LiveVideos />
    </Suspense>
  );
}
