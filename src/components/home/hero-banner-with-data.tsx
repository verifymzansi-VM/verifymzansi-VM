import { ShowroomCardCarousel } from "@/components/showrooms/showroom-card-carousel";
import { generatedMzansiShowroomBackground } from "@/components/showrooms/showroom-backgrounds";
import { loadShowroomItems } from "@/lib/showroom/feed";
import { HomeWelcome } from "@/components/home/home-welcome";

/**
 * Async server component that fetches the home showroom and renders the
 * carousel, with the desktop welcome beside the cards. Designed to be wrapped
 * in <Suspense> so the rest of the homepage streams immediately.
 */
export async function HeroBannerWithData() {
  const carouselItems = await loadShowroomItems("home");

  return (
    <ShowroomCardCarousel
      items={carouselItems}
      surface="showroom:home"
      emptyTitle="Welcome to VerifyMzansi"
      emptyDescription="Explore business profiles, listings, tourism, and events across South Africa."
      background={generatedMzansiShowroomBackground}
      className="showroom-fill"
      desktopAside={<HomeWelcome />}
    />
  );
}
