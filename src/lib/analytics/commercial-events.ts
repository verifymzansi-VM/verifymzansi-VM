/**
 * Client-side commercial analytics: impressions and contact actions are queued
 * and flushed in small batches with sendBeacon. Aggregates only — the server
 * stores a hashed viewer key and never exposes it to organisations.
 */
import { isYouTubeHost } from "@/lib/analytics/acquisition";

export const COMMERCIAL_EVENT_TYPES = [
  "impression",
  "detail_view",
  "whatsapp_click",
  "phone_click",
  "website_click",
  "share",
  "directions_click",
  "booking_click",
  "ticket_click",
  "order_click",
  "app_click",
  "social_click",
  "save",
  "search_appearance",
  "homepage_appearance",
  "showroom_appearance",
  "organisation_directory_appearance",
  "sponsor_click",
] as const;

export type CommercialEventType = (typeof COMMERCIAL_EVENT_TYPES)[number];
export type CommercialEventTable = "listings" | "businesses" | "promotions" | "organisations";

export interface CommercialEvent {
  table: CommercialEventTable;
  id: string;
  type: CommercialEventType;
  surface?: string;
  source?: string;
}

const ENDPOINT = "/api/analytics/events";
/** Fired by share buttons; the detail-page tracker attributes it to the content. */
export const CONTENT_SHARED_EVENT = "vm:content-shared";
const MAX_BATCH = 50;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let queue: CommercialEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let listening = false;

/** Where a visit came from, judged by its referrer alone. */
export function trafficSourceFor(referrer: string, ownHost: string): string | undefined {
  if (!referrer) return undefined;
  try {
    const host = new URL(referrer).hostname;
    if (host === ownHost) return "internal";
    // Social first: the YouTube Android app's referrer host contains "google".
    if (
      /facebook|instagram|tiktok|twitter|x\.com|linkedin|whatsapp/.test(host) ||
      isYouTubeHost(host)
    )
      return "social";
    if (/google|bing|duckduckgo|yahoo/.test(host)) return "search";
    return "referral";
  } catch {
    return undefined;
  }
}

function trafficSource(): string | undefined {
  if (typeof document === "undefined") return undefined;
  return trafficSourceFor(document.referrer, window.location.hostname);
}

function send(events: CommercialEvent[]) {
  if (events.length === 0) return;
  const body = JSON.stringify({ events });
  if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    const blob = new Blob([body], { type: "application/json" });
    if (navigator.sendBeacon(ENDPOINT, blob)) return;
  }
  void fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {
    // Analytics must never interrupt browsing.
  });
}

function flushCommercialEvents() {
  if (timer) clearTimeout(timer);
  timer = null;
  while (queue.length > 0) send(queue.splice(0, MAX_BATCH));
}

/** Queue events; flushed after a short delay, on page hide, or when full. */
export function trackCommercialEvents(events: CommercialEvent[]) {
  if (typeof window === "undefined") return;
  if (typeof navigator !== "undefined" && navigator.doNotTrack === "1") return;
  const source = trafficSource();
  // Empty-state cards use ids like "mzansi-business-empty"; the server rejects
  // a batch with any non-UUID id, which would drop the real events with it.
  const valid = events.filter((event) => UUID_PATTERN.test(event.id));
  if (valid.length === 0) return;
  queue.push(...valid.map((event) => ({ source, ...event })));
  if (!listening) {
    listening = true;
    window.addEventListener("pagehide", flushCommercialEvents);
    // Send before a hidden tab is throttled or discarded (app switch, lock).
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushCommercialEvents();
    });
  }
  if (queue.length >= MAX_BATCH) {
    flushCommercialEvents();
    return;
  }
  if (!timer) timer = setTimeout(flushCommercialEvents, 2000);
}

/** Contact actions (WhatsApp, phone, website) are sent immediately. */
export function trackContactAction(
  table: CommercialEventTable,
  id: string | null | undefined,
  type: Extract<
    CommercialEventType,
    | "whatsapp_click"
    | "phone_click"
    | "website_click"
    | "share"
    | "save"
    | "directions_click"
    | "booking_click"
    | "ticket_click"
    | "order_click"
    | "app_click"
    | "social_click"
  >,
  surface?: string
) {
  if (!id) return;
  trackCommercialEvents([{ table, id, type, surface }]);
  flushCommercialEvents();
}

/**
 * A click on a Business Sponsor (strip chip, home tile or /sponsors card).
 * Recorded against the organisation so its activity report can show the
 * traffic VerifyMzansi sent; views and clicks only, never enquiries.
 */
export function trackSponsorClick(organisationId: string, surface: SponsorSurface) {
  trackCommercialEvents([
    { table: "organisations", id: organisationId, type: "sponsor_click", surface },
  ]);
  flushCommercialEvents();
}

export type SponsorSurface = "sponsor_strip" | "sponsor_home" | "sponsors_index" | "sponsor_filter";
