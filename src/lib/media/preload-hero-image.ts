import { getImageProps } from "next/image";
import { preload } from "react-dom";
import { normalizeMediaUrl } from "@/lib/utils/media-url";

/**
 * Emits a high-priority `<link rel="preload" as="image">` in the SSR head so
 * the browser fetches the primary hero photo/poster immediately without
 * waiting for client hydration or streamed layout styles.
 */
export function preloadHeroImage(
  url: string | null | undefined,
  options?: { sizes?: string; media?: string }
): void {
  if (!url) return;
  const normalized = normalizeMediaUrl(url);
  if (!normalized || normalized.startsWith("blob:") || normalized.startsWith("data:")) return;

  const { props } = getImageProps({
    src: normalized,
    alt: "",
    fill: true,
    sizes: options?.sizes ?? "(max-width: 640px) 320px, 330px",
  });

  preload(props.src, {
    as: "image",
    fetchPriority: "high",
    ...(options?.media ? { media: options.media } : {}),
    ...(props.srcSet ? { imageSrcSet: props.srcSet, imageSizes: props.sizes } : {}),
  });
}
