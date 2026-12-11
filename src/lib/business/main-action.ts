import { normalizeUserEnteredUrl } from "@/lib/utils/external-url";

/**
 * The poster's main button: what people should do first when they see a
 * Business or Tourism post. Stored as category_details.primary_action; the
 * app store links as category_details.app_store_url and play_store_url.
 */
export const MAIN_ACTIONS = ["whatsapp", "call", "enquiry", "website", "booking", "app"] as const;
export type MainAction = (typeof MAIN_ACTIONS)[number];

/** The form's choices, in the order shown. The button says exactly what it does. */
export const MAIN_ACTION_OPTIONS: ReadonlyArray<{
  value: MainAction;
  label: string;
  needs: string;
}> = [
  { value: "whatsapp", label: "WhatsApp", needs: "Switch on WhatsApp under contact options." },
  { value: "call", label: "Call", needs: "Switch on calls under contact options." },
  {
    value: "enquiry",
    label: "Send an enquiry",
    needs: "Switch on enquiries under contact options.",
  },
  { value: "website", label: "Visit website", needs: "Add your website address." },
  { value: "booking", label: "Book online", needs: "Add your booking link." },
  { value: "app", label: "Get the app", needs: "Add an App Store or Google Play link." },
];

export function isMainAction(value: unknown): value is MainAction {
  return typeof value === "string" && (MAIN_ACTIONS as readonly string[]).includes(value);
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
  website: string | null | undefined;
  bookingUrl: string | null | undefined;
  appStoreUrl: string | null | undefined;
  playStoreUrl: string | null | undefined;
};

/** The main button can work: its contact option is on, or its link is filled in. */
export function mainActionAvailable(action: MainAction, channels: MainActionChannels): boolean {
  switch (action) {
    case "whatsapp":
      return channels.contactMethods.includes("whatsapp");
    case "call":
      return channels.contactMethods.includes("call");
    case "enquiry":
      return channels.contactMethods.includes("form");
    case "website":
      return Boolean(channels.website?.trim());
    case "booking":
      return Boolean(channels.bookingUrl?.trim());
    case "app":
      return Boolean(
        storeLink("app_store_url", channels.appStoreUrl) ??
        storeLink("play_store_url", channels.playStoreUrl)
      );
  }
}

/**
 * The main-button keys a save keeps: a known choice that can work, and the
 * store links that really point to the stores. Anything else is dropped.
 */
export function cleanMainActionDetails(
  details: Record<string, unknown>,
  channels: Omit<MainActionChannels, "appStoreUrl" | "playStoreUrl">
): { primary_action?: MainAction; app_store_url?: string; play_store_url?: string } {
  const out: { primary_action?: MainAction; app_store_url?: string; play_store_url?: string } = {};
  const appStore = storeLink("app_store_url", details.app_store_url);
  const playStore = storeLink("play_store_url", details.play_store_url);
  if (appStore) out.app_store_url = appStore;
  if (playStore) out.play_store_url = playStore;
  const action = details.primary_action;
  if (
    isMainAction(action) &&
    mainActionAvailable(action, { ...channels, appStoreUrl: appStore, playStoreUrl: playStore })
  )
    out.primary_action = action;
  return out;
}

/** The main-button keys of a saved post's details, as a public page reads them. */
export function readMainAction(details: Record<string, unknown> | null | undefined): {
  action: MainAction | null;
  appStoreUrl: string | null;
  playStoreUrl: string | null;
} {
  const source = details ?? {};
  return {
    action: isMainAction(source.primary_action) ? source.primary_action : null,
    appStoreUrl: storeLink("app_store_url", source.app_store_url),
    playStoreUrl: storeLink("play_store_url", source.play_store_url),
  };
}
