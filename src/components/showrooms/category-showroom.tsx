import { cache, Suspense, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { feedSourceAttribute } from "@/lib/feed/session";
import { loadShowroomItems } from "@/lib/showroom/feed";
import { cn } from "@/lib/utils";
import "@/styles/showroom.css";
import {
  CATEGORY_LISTINGS_ID,
  CATEGORY_SHOWROOMS,
  type CategoryShowroomContent,
} from "./category-showroom-content";
import { CategoryExploreButton } from "./category-explore-button";
import { CategoryVideoModeButton } from "./category-video-mode-button";
import { CategoryShowroomDeck } from "./category-showroom-deck";
import { preloadShowroomBackground } from "./showroom-section-shell";

/** One read of the area's posts per request, shared by the deck and the swipe button. */
const loadAreaItems = cache((vertical: CategoryShowroomVertical) => loadShowroomItems(vertical));

/** Same split as the showroom artwork: portrait phones get the mobile file, the rest this one. */
const DESKTOP_ARTWORK_MEDIA = "(min-width: 768px), (orientation: landscape)";

export type CategoryShowroomVertical = keyof typeof CATEGORY_SHOWROOMS;

/** Each area's colours: emerald for Market, charcoal and gold for Business, teal for Tourism. */
const THEMES = {
  market: {
    browse: "bg-brand-gold-300 text-brand-green-950 hover:bg-brand-gold-200",
    eyebrow: "bg-brand-gold-300 text-brand-green-950",
    chip: "bg-black/25 ring-white/35 hover:bg-white hover:text-brand-green-950",
  },
  business: {
    browse: "bg-brand-gold-300 text-brand-green-950 hover:bg-brand-gold-200",
    eyebrow: "bg-brand-gold-300/15 text-brand-gold-200 ring-1 ring-inset ring-brand-gold-300/45",
    chip: "bg-white/10 ring-white/25 hover:bg-white hover:text-brand-green-950",
  },
  tourism: {
    browse: "bg-brand-gold-300 text-teal-950 hover:bg-brand-gold-200",
    eyebrow: "bg-teal-950/50 text-brand-gold-200 ring-1 ring-inset ring-brand-gold-300/50",
    chip: "bg-teal-950/35 ring-white/35 hover:bg-white hover:text-teal-950",
  },
} as const;

function Artwork({ content, className }: { content: CategoryShowroomContent; className?: string }) {
  const bg = content.background;
  const mobileSrc = bg.mobileSrc ?? bg.src;
  const desktopPosition = bg.objectPosition ?? "center";
  return (
    <div
      className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}
      aria-hidden="true"
    >
      <picture>
        <source media={DESKTOP_ARTWORK_MEDIA} srcSet={bg.src} />
        {/* The page's LCP element: one precompressed file, chosen before download. */}
        <img
          src={mobileSrc}
          alt=""
          width={600}
          height={800}
          loading="eager"
          decoding="async"
          fetchPriority="high"
          className="category-showroom-art absolute inset-0 h-full w-full object-cover"
          style={
            {
              "--showroom-desktop-position": desktopPosition,
              "--showroom-mobile-position": bg.mobileObjectPosition ?? desktopPosition,
            } as CSSProperties
          }
          data-showroom-background="responsive"
        />
      </picture>
      <div className="category-showroom-light absolute inset-0" />
    </div>
  );
}

function Intro({
  content,
  vertical,
  large = false,
}: {
  content: CategoryShowroomContent;
  vertical: CategoryShowroomVertical;
  large?: boolean;
}) {
  const theme = THEMES[vertical];
  return (
    <>
      <p
        className={cn(
          "inline-flex w-fit items-center rounded-full px-3 py-1 text-xs font-bold",
          theme.eyebrow
        )}
      >
        {content.eyebrow}
      </p>
      <h2
        id={`${vertical}-showroom-title`}
        className={cn(
          "mt-2 font-display font-bold leading-[1.08] tracking-tight text-white [text-wrap:balance]",
          large ? "text-[1.75rem] sm:text-5xl xl:text-6xl" : "text-[1.6rem] sm:text-4xl lg:text-5xl"
        )}
      >
        {content.headline}
      </h2>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/90 sm:mt-3 sm:text-base lg:text-lg">
        {content.intro}
      </p>
    </>
  );
}

function Chips({
  content,
  vertical,
}: {
  content: CategoryShowroomContent;
  vertical: CategoryShowroomVertical;
}) {
  const chipClass = cn(
    "inline-flex h-11 items-center justify-center rounded-full px-4 text-sm font-semibold text-white ring-1 ring-inset transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
    THEMES[vertical].chip
  );
  return (
    <nav aria-label={`${content.eyebrow} categories`} className="mt-4 sm:mt-5">
      <ul
        className={cn(
          "flex gap-2 pb-1",
          vertical === "tourism"
            ? "flex-col"
            : "-mx-4 overflow-x-auto px-4 scrollbar-hide sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
        )}
      >
        {content.chips.map((chip) => (
          <li
            key={chip.href}
            className={chip.shortcuts ? "flex items-center gap-1.5 sm:gap-2" : "shrink-0"}
          >
            <Link
              href={chip.href}
              // The area pages share a per-visitor request limit; six chips
              // prefetching would spend it on every visit.
              prefetch={false}
              className={cn(
                chipClass,
                chip.shortcuts &&
                  "w-16 shrink-0 bg-teal-950/70 px-1 text-xs text-brand-gold-200 sm:w-20 sm:text-sm"
              )}
            >
              {chip.label}
            </Link>
            {chip.shortcuts ? (
              <ul
                aria-label={chip.label}
                className="grid min-w-0 max-w-sm flex-1 grid-cols-3 gap-1.5"
              >
                {chip.shortcuts.map((shortcut) => (
                  <li key={shortcut.href}>
                    <Link
                      href={shortcut.href}
                      prefetch={false}
                      className={cn(
                        chipClass,
                        "w-full px-1 text-center text-xs leading-tight sm:text-sm"
                      )}
                    >
                      {shortcut.label}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Actions({
  content,
  vertical,
}: {
  content: CategoryShowroomContent;
  vertical: CategoryShowroomVertical;
}) {
  return (
    <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
      {/* Phones and tablets: Video mode. Desktop: the post viewer on the deck's front post. */}
      <Suspense fallback={<MainButtons content={content} vertical={vertical} />}>
        <AreaMainButtons content={content} vertical={vertical} />
      </Suspense>
      <Link
        href={content.postHref}
        className="hidden h-11 items-center gap-1 px-1 text-sm font-semibold text-white underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:inline-flex"
      >
        {content.postLabel}
        <ArrowRight aria-hidden="true" className="h-4 w-4" />
      </Link>
    </div>
  );
}

function MainButtons({
  content,
  vertical,
}: {
  content: CategoryShowroomContent;
  vertical: CategoryShowroomVertical;
}) {
  const primary = THEMES[vertical].browse;
  return (
    <>
      <CategoryVideoModeButton label={content.swipeLabel} className={primary} />
      <CategoryExploreButton
        frontKey={vertical}
        label={content.exploreLabel}
        fallbackHref={`#${CATEGORY_LISTINGS_ID}`}
        fallbackLabel={content.browseLabel}
        className={primary}
      />
    </>
  );
}

/**
 * The welcome's main buttons, shown while the area's posts load. An area with
 * no posts has nothing to swipe through or explore, so they go and the
 * listings' empty box ("Post a listing") is the screen's one main button
 * (group 66).
 */
async function AreaMainButtons({
  content,
  vertical,
}: {
  content: CategoryShowroomContent;
  vertical: CategoryShowroomVertical;
}) {
  const items = await loadAreaItems(vertical);
  if (items.length === 0) return null;
  return <MainButtons content={content} vertical={vertical} />;
}

export async function ShowroomDeck({ vertical }: { vertical: CategoryShowroomVertical }) {
  const items = await loadAreaItems(vertical);
  if (items.length === 0) return null;
  return (
    <CategoryShowroomDeck items={items} surface={`showroom:${vertical}`} frontKey={vertical} />
  );
}

/** Desktop only: the smaller home showroom; its room is kept while it loads. */
function LiveSlot({
  vertical,
  className,
}: {
  vertical: CategoryShowroomVertical;
  className?: string;
}) {
  return (
    <div className={cn("relative z-[2] hidden shrink-0 lg:block", className)}>
      <Suspense fallback={<div className="category-deck" />}>
        <ShowroomDeck vertical={vertical} />
      </Suspense>
    </div>
  );
}

function Shell({
  vertical,
  className,
  children,
}: {
  vertical: CategoryShowroomVertical;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={`${vertical}-showroom-title`}
      data-category-theme={vertical}
      data-testid="category-showroom"
      // The post viewer opened from here continues through the deck's posts.
      data-feed-source={feedSourceAttribute({
        kind: "rail",
        label: CATEGORY_SHOWROOMS[vertical].eyebrow,
        wrap: true,
      })}
      className={cn("relative isolate w-full overflow-hidden", className)}
    >
      {children}
    </section>
  );
}

/**
 * Mzansi Market, "the street market": the market street fills the room, the
 * welcome reads over a warm emerald shade (from the top on phones, from the
 * left on desktop), with live posts on the right on desktop.
 */
function MarketShowroom({ content }: { content: CategoryShowroomContent }) {
  return (
    <Shell vertical="market" className="bg-brand-green-950">
      <Artwork content={content} />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-b from-brand-green-950/90 via-brand-green-950/55 to-brand-green-950/80 lg:bg-gradient-to-r lg:from-brand-green-950/95 lg:via-brand-green-950/60 lg:to-brand-green-950/10"
      />
      <div className="container-page relative flex items-center gap-10 py-6 sm:py-8 lg:min-h-[480px] lg:py-8">
        <div className="min-w-0 max-w-2xl flex-1">
          <Intro content={content} vertical="market" />
          <Chips content={content} vertical="market" />
          <Actions content={content} vertical="market" />
        </div>
        <LiveSlot vertical="market" className="ml-auto" />
      </div>
    </Shell>
  );
}

/**
 * Mzansi Business, "the directory": an orderly split. Phones show the business
 * street as a band above a solid green panel carrying the Mzansi pattern;
 * desktop sets the panel on the left with a slanted edge and the street on the
 * right, live profiles on it.
 */
function BusinessShowroom({ content }: { content: CategoryShowroomContent }) {
  return (
    <Shell vertical="business" className="bg-brand-green-900">
      <div
        aria-hidden="true"
        className="mzansi-pattern pointer-events-none absolute inset-0 opacity-[0.08] invert lg:hidden"
      />
      <div className="relative h-16 sm:h-40 lg:absolute lg:inset-0 lg:h-auto">
        <Artwork content={content} />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-transparent to-brand-green-900 lg:bg-gradient-to-r lg:from-brand-green-900/40 lg:to-transparent"
        />
      </div>
      <div
        aria-hidden="true"
        className="absolute inset-y-0 left-0 hidden w-[58%] bg-brand-green-900 [clip-path:polygon(0_0,100%_0,86%_100%,0_100%)] lg:block"
      >
        <div className="mzansi-pattern absolute inset-0 opacity-[0.08] invert" />
      </div>
      <div className="container-page relative flex items-center gap-10 pb-6 pt-0 sm:pb-8 lg:min-h-[480px] lg:py-8">
        <div className="min-w-0 max-w-xl flex-1">
          <Intro content={content} vertical="business" />
          <Chips content={content} vertical="business" />
          <Actions content={content} vertical="business" />
        </div>
        <LiveSlot vertical="business" className="ml-auto mr-6" />
      </div>
    </Shell>
  );
}

/**
 * Tourism & Events, "the travel magazine": the coast and stage fill the room
 * like a cover, a sunset glow at the top and the welcome at the bottom in a
 * larger headline; live places and events sit high on the right on desktop.
 */
function TourismShowroom({ content }: { content: CategoryShowroomContent }) {
  return (
    <Shell vertical="tourism" className="bg-teal-950">
      <Artwork content={content} />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(ellipse_at_85%_0%,rgba(255,194,77,0.28),transparent_55%)]"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-teal-950/95 via-teal-950/50 to-teal-950/10 lg:max-xl:to-teal-950/50 xl:via-teal-950/40"
      />
      {/* Behind the words only, so they read over the bright sand and sea. */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-teal-950/35 lg:bg-transparent lg:bg-gradient-to-r lg:from-teal-950/85 lg:via-teal-950/50 lg:via-40% lg:to-transparent lg:to-65%"
      />
      <div className="container-page relative flex min-h-[min(26rem,52svh)] items-end gap-4 py-6 sm:py-8 lg:min-h-[480px] lg:py-8 xl:gap-10">
        <div className="min-w-0 max-w-3xl flex-1">
          <Intro content={content} vertical="tourism" large />
          <Chips content={content} vertical="tourism" />
          <Actions content={content} vertical="tourism" />
        </div>
        <LiveSlot vertical="tourism" className="ml-auto self-center xl:self-start" />
      </div>
    </Shell>
  );
}

/**
 * An area page's welcome for a first-time visitor: where they are, what they
 * will find and what they can do, over a slowly moving scene of the area. The
 * swiping showroom stays on the home page.
 */
export function CategoryShowroom({ vertical }: { vertical: CategoryShowroomVertical }) {
  const content = CATEGORY_SHOWROOMS[vertical];
  preloadShowroomBackground(content.background);
  if (vertical === "business") return <BusinessShowroom content={content} />;
  if (vertical === "tourism") return <TourismShowroom content={content} />;
  return <MarketShowroom content={content} />;
}
