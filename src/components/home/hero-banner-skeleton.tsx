import { HomeWelcome } from "@/components/home/home-welcome";
import { ShowroomCardCarouselSkeleton } from "@/components/showrooms/showroom-card-carousel-skeleton";
import { generatedMzansiShowroomBackground } from "@/components/showrooms/showroom-backgrounds";

/**
 * Skeleton shown while the HeroBanner data streams in via Suspense.
 * Includes the desktop HomeWelcome layer immediately so desktop browsers never
 * flash the older full-width photo showroom before the real cards arrive.
 */
export function HeroBannerSkeleton() {
  return (
    <ShowroomCardCarouselSkeleton
      background={generatedMzansiShowroomBackground}
      className="showroom-fill"
      desktopAside={<HomeWelcome />}
    />
  );
}
