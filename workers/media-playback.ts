import { playbackDenied, protectPlayback } from "../src/lib/media/playback";

/**
 * A Workers Route in front of the existing R2 custom domain. Origin fetch
 * keeps R2 byte ranges and caching. Only the app's staff route sends attachments.
 */
const mediaPlayback = {
  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).searchParams.has("download")) return playbackDenied();
    const response = await fetch(request);
    if (request.method === "OPTIONS") return response;
    return protectPlayback(request, response);
  },
};

export default mediaPlayback;
