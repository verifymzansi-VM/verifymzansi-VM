/**
 * Deter direct navigation, Save As and off-site embeds on both delivery paths.
 * Browser metadata is a playback hint, never authority to download a file.
 * A determined viewer can still copy playback bytes or record their screen.
 */
function isSitePlayback(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  const dest = headers.get("sec-fetch-dest");
  if (site && site !== "same-origin" && site !== "same-site") return false;
  // Some embedded WebKit players delegate byte ranges to the OS. These
  // requests have neither browser metadata nor a referrer. A browser
  // navigation or a cross-site request must never take this fallback.
  if (
    !site &&
    !dest &&
    !headers.has("referer") &&
    !headers.has("origin") &&
    /^bytes=\d+-\d*$/.test(headers.get("range") ?? "") &&
    /^(?:NSPlayer\/[^ ]+ WMFSDK\/|AppleCoreMedia\/)/i.test(headers.get("user-agent") ?? "")
  ) {
    return true;
  }
  if (!site || !dest) {
    // Older WebKit media requests may have a referrer but no Fetch Metadata.
    if (!/^https:\/\/(?:www\.)?verifymzansi\.com\//i.test(headers.get("referer") ?? ""))
      return false;
  }
  if (dest === "empty") {
    // The player prefetches only the first 256 KiB of the next slide.
    return headers.get("range") === "bytes=0-262143";
  }
  return !dest || dest === "video";
}

export function playbackDenied() {
  return new Response(null, {
    status: 403,
    headers: { "Cache-Control": "private, no-store", "CDN-Cache-Control": "no-store" },
  });
}

/** Keep edge caching upstream of the check, never reuse playback for navigation. */
export function protectPlayback(request: Request, response: Response): Response {
  if (!response.headers.get("content-type")?.toLowerCase().startsWith("video/")) return response;
  if (
    !isSitePlayback(request.headers) ||
    (request.headers.get("sec-fetch-dest") === "empty" && response.status !== 206)
  ) {
    void response.body?.cancel().catch(() => {
      // The stream may already be closed. No bytes are forwarded in either case.
    });
    return playbackDenied();
  }
  const headers = new Headers(response.headers);
  headers.set("Cross-Origin-Resource-Policy", "same-site");
  headers.set("Cache-Control", "private, no-store");
  headers.set("Content-Disposition", "inline");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(response.body, { status: response.status, headers });
}
