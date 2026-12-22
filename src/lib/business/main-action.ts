import { isValidUserEnteredUrl, normalizeUserEnteredUrl } from "@/lib/utils/external-url";

/**
 * The poster's main button: what people should do first when they see a post.
 * Each area offers only the buttons that make sense there, and each category
 * starts with a sensible one, so most posters need not choose.
 *
 * Stored as category_details.primary_action for Business and Tourism posts
 * (with app_store_url, play_store_url and order_url beside it), and as the
 * presentation's primary_action for Market listings and Events.
 */
export const MAIN_ACTIONS = [
  "whatsapp",
  "call",
  "enquiry",
  "website",
  "booking",
  "order",
  "app",
  "follow",
  "tickets",
] as const;
export type MainAction = (typeof MAIN_ACTIONS)[number];

export type PostArea = "market" | "business" | "tourism" | "events";

/** The choices each area offers, in the order the form shows them. */
export const AREA_ACTIONS: Record<PostArea, readonly MainAction[]> = {
  market: ["whatsapp", "call", "enquiry", "website"],
  business: ["whatsapp", "call", "enquiry", "website", "booking", "order", "app", "follow"],
  tourism: ["booking", "whatsapp", "call", "enquiry", "website"],
  events: ["tickets", "whatsapp", "call", "enquiry", "website"],
};

/** The button's words: always what it does. */
export function mainActionLabel(action: MainAction, area: PostArea): string {
  switch (action) {
    case "whatsapp":
      return "WhatsApp";
    case "call":
      return "Call";
    case "enquiry":
      return "Send an enquiry";
    case "website":
      return "Visit website";
    case "booking":
      return area === "tourism" ? "Book now" : "Book online";
    case "order":
      return "Order online";
    case "app":
      return "Get the app";
    case "tickets":
      return "Buy tickets";
    case "follow":
      return "Follow us";
  }
}

/** What the post still needs before the button can work. */
export function mainActionNeeds(action: MainAction): string {
  switch (action) {
    case "whatsapp":
      return "Switch on WhatsApp under contact options.";
    case "call":
      return "Switch on calls under contact options.";
    case "enquiry":
      return "Switch on enquiries (contact form) under contact options.";
    case "website":
      return "Add your website address.";
    case "booking":
      return "Add your booking link.";
    case "order":
      return "Add your order link.";
    case "app":
      return "Add an App Store or Google Play link.";
    case "tickets":
      return "Add your tickets link.";
    case "follow":
      return "Choose a social media page below.";
  }
}

/**
 * The button a Business category starts with. Food orders, beauty and health
 * book, shops send people to their website, trades and repairs get a WhatsApp,
 * schools take enquiries. A category not listed has no default: the bar shows
 * its usual buttons.
 */
const BUSINESS_DEFAULTS: Partial<Record<string, MainAction>> = {
  food_dining: "order",
  health_beauty: "booking",
  beauty_personal: "booking",
  health_medical: "booking",
  fitness_wellness: "booking",
  fashion_accessories: "website",
  electronics_tech: "website",
  groceries_essentials: "website",
  home_living: "website",
  trade_maintenance: "whatsapp",
  cleaning_garden: "whatsapp",
  automotive_services: "whatsapp",
  automotive_transport: "whatsapp",
  education_training: "enquiry",
  tourism_hospitality: "booking",
};

/** The button a post starts with when its poster has not chosen one. */
export function defaultMainAction(area: PostArea, category?: string | null): MainAction | null {
  switch (area) {
    case "market":
      return "whatsapp";
    case "tourism":
      return "booking";
    case "events":
      return "tickets";
    case "business":
      return (category && BUSINESS_DEFAULTS[category]) || null;
  }
}

export function isMainAction(value: unknown): value is MainAction {
  return typeof value === "string" && (MAIN_ACTIONS as readonly string[]).includes(value);
}

/** A known choice that this area offers. */
export function isAreaAction(area: PostArea, value: unknown): value is MainAction {
  return isMainAction(value) && AREA_ACTIONS[area].includes(value);
}

const STORE_HOSTS = {
  app_store_url: ["apps.apple.com"],
  play_store_url: ["play.google.com"],
} as const;
export type StoreField = keyof typeof STORE_HOSTS;

/**
 * An App Store or Google Play address, normalised to https, or null when it is
 * empty or not a page on that store (so a store button never leads elsewhere).
 */
export function storeLink(field: StoreField, value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  let url: URL;
  try {
    url = new URL(normalizeUserEnteredUrl(value.trim()));
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!(STORE_HOSTS[field] as readonly string[]).includes(url.hostname.toLowerCase())) return null;
  if (url.username || url.password || url.port) return null;
  url.protocol = "https:";
  const href = url.toString();
  return href.length <= 500 ? href : null;
}

export const STORE_LINK_ERRORS: Record<StoreField, string> = {
  app_store_url: "Enter an App Store link (apps.apple.com).",
  play_store_url: "Enter a Google Play link (play.google.com).",
};

/** What a post offers, to check that its main button can work. */
export type MainActionChannels = {
  contactMethods: readonly string[];
  followUrl?: string | null;
  website?: string | null;
  bookingUrl?: string | null;
  orderUrl?: string | null;
  ticketsUrl?: string | null;
  appStoreUrl?: string | null;
  playStoreUrl?: string | null;
};

const filled = (value: string | null | undefined) => Boolean(value?.trim());

/** The main button can work: its contact option is on, or its link is filled in. */
export function mainActionAvailable(action: MainAction, channels: MainActionChannels): boolean {
  switch (action) {
    case "whatsapp":
      return channels.contactMethods.includes("whatsapp");
    case "call":
      return channels.contactMethods.includes("call");
    case "enquiry":
      // Business and Tourism call the inbox "form"; a Market listing's
      // private enquiry ("in_app") is always on.
      return channels.contactMethods.includes("form") || channels.contactMethods.includes("in_app");
    case "website":
      return filled(channels.website);
    case "follow":
      return filled(channels.followUrl);
    case "booking":
      return filled(channels.bookingUrl);
    case "order":
      return filled(channels.orderUrl);
    case "tickets":
      return filled(channels.ticketsUrl);
    case "app":
      return Boolean(
        storeLink("app_store_url", channels.appStoreUrl) ??
        storeLink("play_store_url", channels.playStoreUrl)
      );
  }
}

/** The poster's choice when this area offers it and the post can use it; else null. */
export function keptMainAction(
  area: PostArea,
  value: unknown,
  channels: MainActionChannels
): MainAction | null {
  return isAreaAction(area, value) && mainActionAvailable(value, channels) ? value : null;
}

/**
 * The Business and Tourism main-button keys a save keeps (category_details):
 * a choice the area offers and the post can use, the store links that really
 * point to the stores, and an order link. Anything else is dropped.
 */
export function cleanMainActionDetails(
  area: "business" | "tourism",
  details: Record<string, unknown>,
  channels: Omit<MainActionChannels, "appStoreUrl" | "playStoreUrl" | "orderUrl">,
  normaliseLink: (value: unknown) => string | null
): {
  action_order?: (MainAction | null)[];
  follow_network?: string;
  primary_action?: MainAction;
  app_store_url?: string;
  play_store_url?: string;
  order_url?: string;
} {
  const out: {
    action_order?: (MainAction | null)[];
    follow_network?: string;
    primary_action?: MainAction;
    app_store_url?: string;
    play_store_url?: string;
    order_url?: string;
  } = {};
  if (area === "business") {
    const appStore = storeLink("app_store_url", details.app_store_url);
    const playStore = storeLink("play_store_url", details.play_store_url);
    const order = normaliseLink(details.order_url);
    if (appStore) out.app_store_url = appStore;
    if (playStore) out.play_store_url = playStore;
    if (order) out.order_url = order;
  }
  const action = keptMainAction(area, details.primary_action, {
    ...channels,
    appStoreUrl: out.app_store_url,
    playStoreUrl: out.play_store_url,
    orderUrl: out.order_url,
  });
  if (action) out.primary_action = action;
  if (
    area === "business" &&
    channels.followUrl &&
    typeof details.follow_network === "string" &&
    SOCIAL_NETWORKS.includes(details.follow_network)
  )
    out.follow_network = details.follow_network;
  const order = readOrder(details.action_order);
  if (order.some(Boolean)) out.action_order = order;
  return out;
}

/** The Business and Tourism main-button keys of a saved post, as a public page reads them. */
export function readMainAction(details: Record<string, unknown> | null | undefined): {
  action: MainAction | null;
  appStoreUrl: string | null;
  playStoreUrl: string | null;
  orderUrl: string | null;
} {
  const source = details ?? {};
  return {
    action: isMainAction(source.primary_action) ? source.primary_action : null,
    appStoreUrl: storeLink("app_store_url", source.app_store_url),
    playStoreUrl: storeLink("play_store_url", source.play_store_url),
    orderUrl:
      typeof source.order_url === "string" && source.order_url.trim() ? source.order_url : null,
  };
}

/**
 * The button a page puts first: the poster's choice when the area offers it
 * and the post can use it, else the category's default when the post can use
 * that, else null (the page shows its usual buttons).
 */
export function resolveMainAction(
  area: PostArea,
  category: string | null | undefined,
  chosen: unknown,
  channels: MainActionChannels
): MainAction | null {
  const picked = keptMainAction(area, chosen, channels);
  if (picked) return picked;
  const fallback = defaultMainAction(area, category);
  return fallback && mainActionAvailable(fallback, channels) ? fallback : null;
}

/** When neither the poster's choice nor the usual one can be used: the first way to reach them. */
const FALLBACK_ACTIONS = ["whatsapp", "call", "enquiry", "website"] as const;

/**
 * The main button video mode and the form's preview show: resolveMainAction,
 * else (a stay with no booking page, an event with no ticket link) the first
 * of WhatsApp, Call, Enquire and the website that the post has. Null only
 * when the post offers none of them.
 */
export function shownMainAction(
  area: PostArea,
  category: string | null | undefined,
  chosen: unknown,
  channels: MainActionChannels
): MainAction | null {
  return (
    resolveMainAction(area, category, chosen, channels) ??
    FALLBACK_ACTIONS.find((fallback) => mainActionAvailable(fallback, channels)) ??
    null
  );
}

const SOCIAL_DOMAINS: Record<string, string[]> = {
  facebook: ["facebook.com", "fb.com"],
  instagram: ["instagram.com"],
  twitter: ["twitter.com", "x.com"],
  youtube: ["youtube.com", "youtu.be"],
  tiktok: ["tiktok.com"],
};
const SOCIAL_NETWORKS = Object.keys(SOCIAL_DOMAINS);
export function followLink(details: Record<string, unknown> | null | undefined, links: unknown) {
  const key = details?.follow_network;
  if (
    typeof key !== "string" ||
    !SOCIAL_NETWORKS.includes(key) ||
    !links ||
    typeof links !== "object"
  )
    return null;
  const link = (links as Record<string, unknown>)[key];
  if (typeof link !== "string" || !isValidUserEnteredUrl(link)) return null;
  const url = new URL(normalizeUserEnteredUrl(link));
  if (
    url.port ||
    !SOCIAL_DOMAINS[key].some(
      (domain) => url.hostname === domain || url.hostname.endsWith("." + domain)
    )
  )
    return null;
  url.protocol = "https:";
  return url.href;
}
export function readOrder(value: unknown): (MainAction | null)[] {
  return Array.isArray(value) ? value.slice(0, 2).map((x) => (isMainAction(x) ? x : null)) : [];
}
/** Reserve explicitly chosen slots before filling the rest, never repeating a channel. */
export function orderedActions(
  main: MainAction | null,
  order: unknown,
  available: readonly MainAction[]
) {
  const saved = readOrder(order);
  const slots: (MainAction | null)[] = [main, saved[0] ?? null, saved[1] ?? null];
  const used = new Set<MainAction>();
  const result = slots.map((x) => {
    if (!x || !available.includes(x) || used.has(x)) return null;
    used.add(x);
    return x;
  });
  const rest = available.filter((a) => !used.has(a));
  return result.map((a) => a ?? rest.shift()).filter((a): a is MainAction => !!a);
}
