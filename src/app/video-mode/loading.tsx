import { BrandLoading } from "./loader";

/**
 * Video mode opens full screen on the brand green. Without its own loading
 * file the shared fallback (site header and light placeholders) painted first
 * and then jumped to the dark viewer.
 */
export default function VideoModeLoading() {
  return <BrandLoading loadingFrame />;
}
