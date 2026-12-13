import { ShowroomCardCarousel } from "@/components/showrooms/showroom-card-carousel";
import { generatedMzansiShowroomBackground } from "@/components/showrooms/showroom-backgrounds";
import { loadShowroomItems } from "@/lib/showroom/feed";
import { preloadHeroImage } from "@/lib/media/preload-hero-image";
import { HomeWelcome } from "@/components/home/home-welcome";

/**
 * Async server component that fetches the home showroom and renders the
 * carousel, with the desktop welcome beside the cards. Designed to be wrapped
 * in <Suspense> so the rest of the homepage streams immediately.
 */
export async function HeroBannerWithData() {
  const carouselItems = await loadShowroomItems("home");
  // On desktop Home, HomeWelcome covers the showroom background photo so the
  // front showroom card's cover image is the LCP element.
  const firstCard = carouselItems[0];
  if (firstCard) {
    preloadHeroImage(firstCard.posterUrl || firstCard.mediaUrl, {
      sizes: "(max-width: 767px) 260px, (max-width: 1023px) 300px, 440px",
      media: "(min-width: 1024px)",
    });
  }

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
