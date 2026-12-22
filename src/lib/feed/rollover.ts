import { areaBrowse, areaOfBrowse, type FeedArea, type FeedBrowse } from "@/lib/feed/browse";

/**
 * When an area's posts run out, Video mode and the desktop post viewer carry
 * straight on into the next area, in a loop: Tourism, then Events, then
 * Business, then Market, then Tourism again. Going back past an area's first
 * post goes to the area before it.
 */
export const AREA_ORDER: readonly FeedArea[] = ["tourism", "events", "business", "market"];

/** Short names for the left column and the roll-over cue. */
export const AREA_SHORT_LABELS: Record<FeedArea, string> = {
  tourism: "Tourism",
  events: "Events",
  business: "Business",
  market: "Market",
};

export function nextArea(area: FeedArea, direction: 1 | -1 = 1): FeedArea {
  const index = AREA_ORDER.indexOf(area);
  const count = AREA_ORDER.length;
  return AREA_ORDER[(index + direction + count) % count];
}

/**
 * Where the roll-over leaves from. Tourism and events mixed together covers
 * both areas, so it leaves from the last of them, or the first going back.
 */
export function rolloverStart(browse: FeedBrowse, direction: 1 | -1): FeedArea {
  return areaOfBrowse(browse) ?? (direction === 1 ? "events" : "tourism");
}

/**
 * The browse for the area rolled into. The province is the visitor's own
 * place, so it carries on; category, price, condition and event type belong
 * to one area, so they reset, unless the visitor was already in that area
 * during this visit, in which case its earlier filters come back.
 */
export function rolloverBrowse(
  from: FeedBrowse,
  to: FeedArea,
  remembered?: FeedBrowse | null
): FeedBrowse {
  if (remembered && areaOfBrowse(remembered) === to) {
    return { ...remembered, province: from.province };
  }
  return areaBrowse(to, from.province);
}

/** "Business · KwaZulu-Natal", or "Business" for the whole country. */
export function rolloverCue(area: FeedArea, province: string | null): string {
  return province ? `${AREA_SHORT_LABELS[area]} · ${province}` : AREA_SHORT_LABELS[area];
}
