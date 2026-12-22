import { isValidUserEnteredUrl, normalizeUserEnteredUrl } from "./external-url";

export const MAP_PIN_ERROR =
  "Use a shared map link from Google Maps, Apple Maps, Waze, OpenStreetMap, Bing Maps or HERE.";

/** Only map destinations get the pin icon. Website and booking URLs are separate. */
export function mapPinHref(input: unknown): string | null {
  if (typeof input !== "string" || !input.trim() || input.length > 2000) return null;
  const raw = input.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw)) return null;
  if (!isValidUserEnteredUrl(raw)) return null;
  const url = new URL(normalizeUserEnteredUrl(raw));
  if (url.port) return null;
  const host = url.hostname;
  const path = url.pathname;
  const mapsPath = /^\/maps(?:\/|$)/i.test(path);
  const valid =
    (["google.com", "www.google.com", "google.co.za", "www.google.co.za", "goo.gl"].includes(
      host
    ) &&
      mapsPath) ||
    [
      "maps.google.com",
      "maps.google.co.za",
      "maps.apple.com",
      "maps.app.goo.gl",
      "wego.here.com",
      "share.here.com",
      "ul.waze.com",
      "openstreetmap.org",
      "www.openstreetmap.org",
      "osm.org",
    ].includes(host) ||
    (["waze.com", "www.waze.com"].includes(host) &&
      /^\/(?:ul|live-map|livemap)(?:\/|$)/.test(path)) ||
    (["bing.com", "www.bing.com"].includes(host) && mapsPath);
  if (!valid) return null;
  url.protocol = "https:";
  return url.href;
}
