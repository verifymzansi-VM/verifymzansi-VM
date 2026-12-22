import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { CONTENT_TARGET_TYPES } from "@/lib/engagement";
import {
  engagementCaller,
  engagementClientKey,
  isCountableRequest,
  readViewerId,
} from "@/lib/engagement-route";
import { recordFoundationPostViews } from "@/lib/foundation/post-engagement";
import { recordFoundationPostActivity } from "@/lib/foundation/post-performance";
import { createFoundationServiceApi } from "@/lib/foundation/service-api";
import { parseJsonRequest } from "@/lib/utils/api";
import { createLogger } from "@/lib/utils/logger";
import { enforceSameOriginMutation } from "@/lib/utils/mutation-origin";
import { checkLocalRateLimit, checkRateLimit } from "@/lib/utils/rate-limit";

const log = createLogger("EngagementViewRoute");
const PER_POST_VIEW_DAILY_LIMIT = 50;
const PER_POST_WINDOW_MS = 86_400_000;

const viewBatch = z.object({
  events: z
    .array(
      z.object({
        type: z.enum(CONTENT_TARGET_TYPES),
        id: z.uuid(),
        source: z.enum(["video", "page"]),
        surface: z
          .string()
          .max(40)
          .regex(/^[a-z0-9:_-]*$/i)
          .optional(),
        engaged: z.boolean().optional(),
      })
    )
    .min(1)
    .max(20),
});

/** Views one request may count: a browser sends a post's view after 2 seconds,
 * and plays one video at a time, so a real batch holds one or two. */
const MAX_VIEWS = 3;

const notCounted = () => NextResponse.json({ ok: true, counted: [] as string[] });

/**
 * POST /api/engagement/view
 *
 * Views from the pages that show a post, at most three per request. A view
 * counts when a browser either had the post's own page (or the full-screen
 * viewer on it) visible for 2 seconds (source "page";
 * src/hooks/use-track-content-view.ts, use-dwell-view.ts), or played the post's
 * video on a showroom, home or list card for 2 seconds in a row with at least
 * half of it on screen (source "video"; src/components/ui/video-view-tracker.tsx).
 * Never counted: a crawler or headless browser, a prefetch, a browser
 * without an identifier this website signed (it is told `needs_challenge` and
 * gets one from /api/engagement/viewer after a Turnstile check), or views over
 * the per-source limits (`engagement:view` per address, `engagement:view:post`
 * per address and post a day), so a flood from a few sources only uses up
 * their own allowance. The database counts a post at most once per browser in
 * 24 hours and never the owner's or staff views (api.record_post_views).
 */
export async function POST(request: NextRequest) {
  const blocked = enforceSameOriginMutation(request, log);
  if (blocked) return blocked;
  if (!isCountableRequest(request)) return notCounted();
  const parsed = viewBatch.safeParse(await parseJsonRequest(request, { maxBytes: 8192 }));
  if (!parsed.success) return NextResponse.json({ error: "Invalid view payload" }, { status: 400 });
  const views = [
    ...new Set(
      parsed.data.events.filter((e) => e.source === "page" || !e.engaged).map((e) => e.id)
    ),
  ].slice(0, MAX_VIEWS);
  // Engaged video views (30 seconds, or 90% of a shorter video): counted for
  // the owner's Performance page only, once the post's view was counted.
  const engaged = [
    ...new Set(
      parsed.data.events.filter((e) => e.source === "video" && e.engaged).map((e) => e.id)
    ),
  ].slice(0, MAX_VIEWS);
  if (views.length === 0 && engaged.length === 0) return notCounted();

  const viewer = await readViewerId(request);
  if (!viewer)
    return NextResponse.json({ ok: true, counted: [] as string[], needs_challenge: true });

  const client = engagementClientKey(request);
  const limit = await checkRateLimit({
    key: client,
    action: "engagement:view",
    degradedMode: "local",
  });
  if (limit.limited) return notCounted();
  // Each post: at most a few counted views per address and day (checked
  // locally alongside the shared address limit above to avoid N remote DO calls).
  const allowed = views.filter(
    (id) =>
      !checkLocalRateLimit(
        `${client}|${id}`,
        "engagement:view:post",
        PER_POST_VIEW_DAILY_LIMIT,
        PER_POST_WINDOW_MS
      ).limited
  );
  if (allowed.length === 0 && engaged.length === 0) return notCounted();

  const caller = await engagementCaller(request);
  try {
    const service = createFoundationServiceApi();
    const counted =
      allowed.length === 0
        ? []
        : await recordFoundationPostViews(service, {
            postIds: allowed,
            device: viewer.id,
            account: caller.account,
            deviceIssuedAt: viewer.issuedAt,
          });
    // After the views, so a view and its engaged signal in one request count
    // in that order.
    if (engaged.length > 0)
      await recordFoundationPostActivity(service, {
        events: engaged.map((postId) => ({ postId, counter: "engaged_views" as const })),
        device: viewer.id,
        account: caller.account,
      });
    return caller.respond(NextResponse.json({ ok: true, counted }));
  } catch (error) {
    log.error("Failed to record post views", {
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return caller.respond(
      NextResponse.json({ error: "Views are temporarily unavailable" }, { status: 503 })
    );
  }
}
