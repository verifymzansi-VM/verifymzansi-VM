import { Suspense, type ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  Building2,
  Check,
  Clapperboard,
  ChevronDown,
  Eye,
  Landmark,
  MessageCircle,
  Mic,
  ShoppingBag,
  Timer,
  TreePalm,
  User,
  Users,
  Video,
  X,
  type LucideIcon,
} from "lucide-react";
import { Footer } from "@/components/layout/footer";
import { OfficialSocialLinks } from "@/components/shared/official-social-links";
import { Header } from "@/components/layout/header";
import { Breadcrumbs } from "@/components/layout/breadcrumbs";
import { Reveal } from "@/components/marketing/reveal";
import { SpotlightCard } from "@/components/marketing/spotlight-card";
import { LiveVideoShowcase } from "@/components/marketing/live-video-showcase";
import {
  BrandSurface,
  VerificationEmblem,
  brandGoldButtonClassName,
  brandOutlineButtonClassName,
} from "@/components/brand";
import { Button } from "@/components/ui/button";
import { RETAIL_OFFERS, SPONSOR_PROGRAMME_PRICES, formatPlanPrice } from "@/lib/constants/pricing";
import { PLAN_SALES_PAUSED_NOTE } from "@/lib/billing/plan-sales";
import { BILLING_EMAIL } from "@/lib/billing/slot-checkout";
import {
  PACKAGE_MAX_ONLINE_SLOTS,
  PACKAGE_MAX_SLOTS,
  PACKAGE_MIN_SLOTS,
  PACKAGE_POSTS_PER_SLOT_PER_30_DAYS,
  PACKAGE_QUICK_SIZES,
  PACKAGE_SLOT_PRICE_CENTS_PER_30_DAYS,
  PACKAGE_TERMS,
  packageTotalCents,
} from "@/lib/billing/slot-packages";
import { getCommercialCatalog } from "@/lib/commercial/plans";
import { HELLO_CONTACT_EMAIL } from "@/lib/contact-email";
import { SHOW_ADVERTISE_YOUTUBE_LINE } from "@/lib/hidden-features";
import { SLOT_EDIT_ALLOWANCE } from "@/lib/posting/package-rules";
import { getServerPublicRuntimeConfig } from "@/lib/public-runtime-config";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Advertise",
  description:
    "Why advertise on VerifyMzansi, and which option fits: Individual slots, Multi-listing packages with stock tools, and Business Sponsors.",
  alternates: { canonical: "https://verifymzansi.com/advertise" },
};

/** A post's approved edits over its whole life, set by its slot (internal.edit_allowance). */
const EDITS_LINE = `Each live post: ${SLOT_EDIT_ALLOWANCE}`;

const PROPOSAL_HREF = "/contact?topic=organisation_proposal";

const AREAS = [
  {
    icon: ShoppingBag,
    tile: "area-market-tile",
    name: "Mzansi Market",
    body: "Sell to buyers near you: cars, phones, furniture.",
    href: "/post/create-listing",
    browse: "/mzansi-market",
  },
  {
    icon: Building2,
    tile: "area-business-tile",
    name: "Mzansi Business",
    body: "A profile customers can find: shops, trades, services.",
    href: "/post/create-business",
    browse: "/mzansi-business",
  },
  {
    icon: TreePalm,
    tile: "area-tourism-tile",
    name: "Tourism & Events",
    body: "Stays, tours, venues and free event listings.",
    href: "/post/create-tourism",
    browse: "/tourism-events",
  },
] as const;

const CHECKS = {
  yes: [
    "Phone number verified",
    "South African Smart ID card or green ID book and a live selfie reviewed by our team or Didit, our independent verification partner",
    "Every post reviewed before it goes live",
    "Badges show what we reviewed and when: ID reviewed, CIPC registered, Viewed by VerifyMzansi",
  ],
  no: [
    "We only view a business or item (in person or on live video) if you ask for the Viewed by VerifyMzansi badge",
    "We do not check property, vehicles or quality",
    "We do not hold money or guarantee transactions",
    "“Supported by” means the sponsor pays for that business’s place, not a verification",
  ],
} as const;

const BENEFITS = [
  {
    icon: BadgeCheck,
    title: "Buyers can see you are real",
    body: "Your phone, ID and a selfie are reviewed before you go live. Buyers who are wary of scams look for exactly that.",
  },
  {
    icon: Video,
    title: "Show it, don’t just say it",
    body: "Photos and a short video let people see what you sell or offer before they call.",
  },
  {
    icon: MessageCircle,
    title: "Keep every rand",
    body: "Buyers and guests contact you directly by phone or WhatsApp. We never take a cut of a sale or booking.",
  },
  {
    icon: Timer,
    title: "No lock-in",
    body: "Plans run for a fixed number of days and never renew by themselves. You choose whether to go again.",
  },
] as const;

const VIDEO_POINTS = [
  {
    icon: Eye,
    title: "Show the real thing",
    body: "Walk around the car, the room or the stall. Condition and detail are clear in seconds.",
  },
  {
    icon: Mic,
    title: "Let buyers meet you",
    body: "A few seconds of your own voice and face builds trust that text alone can’t.",
  },
  {
    icon: Clapperboard,
    title: "Stand out in the listings",
    body: "Posts with video catch the eye, and the ID reviewed badge tells buyers who is behind it.",
  },
] as const;

interface PackageDetail {
  id: "individual" | "multi-listing" | "programmes";
  icon: LucideIcon;
  name: string;
  eyebrow: string;
  title: string;
  lede: string;
  /** Short line for the chooser cards. */
  who: string;
  audience: readonly string[];
  includes: readonly string[];
  notIncluded: string;
  /** The full-price link: Individual only (its prices are on /pricing; the
   * other packages show their price sheet on this page). */
  pricesHref?: string;
  pricesLabel?: string;
  cta: { href: string; label: string };
}

const PACKAGES: readonly PackageDetail[] = [
  {
    id: "individual",
    icon: User,
    name: "Individual",
    eyebrow: "For one post or one business",
    title: "Sell something, or put your business on the map",
    lede: "Each slot keeps one post live, in any section, and you can hold 1 to 4 slots at a time. The simplest way to reach local buyers, with your ID reviewed before you post.",
    who: "Anyone selling one thing or running one business profile.",
    audience: [
      "Private sellers: a car, phone, furniture or equipment",
      "Tradespeople, freelancers and shop owners who need one business profile",
      "Guesthouses, tour guides and venues with one tourism listing",
      "Community groups sharing an event (events are always free)",
    ],
    includes: [
      "1 to 4 live slots at a time in Mzansi Market, Mzansi Business or Tourism & Events, one post each",
      "An ID reviewed badge, plus optional CIPC registered and Viewed by VerifyMzansi badges for businesses",
      "Photos and a short video on your post",
      "Calls and WhatsApp straight to you, with no commission",
      "Your first post free once your ID is reviewed (7 days), then 30, 90 or 180 days",
      EDITS_LINE,
    ],
    notIncluded: "Not included: guaranteed views, enquiries or sales.",
    pricesHref: "/pricing#plans",
    pricesLabel: "See individual prices",
    cta: { href: "/post/create", label: "Post for free" },
  },
  {
    id: "multi-listing",
    icon: Building2,
    name: "Multi-listing",
    eyebrow: "For dealers, agencies and shops with stock",
    title: "List everything you have, from one account",
    lede: `From ${PACKAGE_MIN_SLOTS} slots at ${formatPlanPrice(PACKAGE_SLOT_PRICE_CENTS_PER_30_DAYS)} per slot per 30 days, for 30, 90 or 180 days, so your whole stock is in front of buyers together.`,
    who: "Dealers, agencies, shops and landlords with several things to list.",
    audience: [
      "Car, bike and equipment dealers",
      "Estate agencies, landlords and property managers",
      "Shops and traders with a large or changing stock",
      "Lodges, tour operators and venues with many units or offerings",
    ],
    includes: [
      `${PACKAGE_MIN_SLOTS} or more live slots at the same time, across every section`,
      "30, 90 or 180 days; all your slots end together",
      "Built-in stock tools: saved templates, one-click Copy post, bulk actions, and spreadsheet upload",
      "Every seller's ID reviewed and every post reviewed before it goes live",
      `Up to ${PACKAGE_POSTS_PER_SLOT_PER_30_DAYS} posts going live per slot per 30 days`,
      EDITS_LINE,
      `Paid online up to Ozow's single-payment limit; above that, or more than ${PACKAGE_MAX_ONLINE_SLOTS} slots, by invoice at the same price`,
    ],
    notIncluded: "Not included: guaranteed views, enquiries or sales.",
    cta: { href: "/pricing/multi-listing", label: "Choose a multi-listing plan" },
  },
  {
    id: "programmes",
    icon: Landmark,
    name: "Business Sponsors",
    eyebrow: "For organisations",
    title: "Business Sponsors",
    lede: "Pay R150 per place per 30 days to give the businesses you choose a live post. Terms of 90 or 180 days, from 10 places.",
    who: "Chambers, municipalities, development programmes and companies that support local businesses.",
    audience: [
      "Chambers of commerce and business associations",
      "Municipalities and local economic development units",
      "Enterprise and supplier development programmes",
      "Companies and funders backing local businesses",
    ],
    includes: [
      "Sponsor 10 to 250+ local businesses with active posting slots (chambers and associations can also list members for free when each business pays for its own posts).",
      "You decide who shows your tag. We review every person's ID before a request reaches you.",
      "A report of totals in your console: live posts, places used, views and enquiries.",
    ],
    notIncluded:
      "Not included: site visits, on-site verification, professional filming, travel or any promise of views, enquiries, sales or B-BBEE recognition.",
    cta: { href: PROPOSAL_HREF, label: "Become a Business Sponsor" },
  },
];

interface PriceSheetData {
  caption: string;
  columns: readonly string[];
  rows: ReadonlyArray<{ label: string; cells: readonly string[]; note?: string }>;
  footnote?: string;
}

function PriceSheet({ caption, columns, rows, footnote }: PriceSheetData) {
  return (
    <div>
      <div className="overflow-hidden rounded-2xl border border-border/70 bg-background">
        <table className="w-full text-sm">
          <caption className="bg-muted/60 px-4 py-3 text-left font-semibold text-foreground">
            {caption}
          </caption>
          <thead>
            <tr className="border-t border-border/60 text-left text-muted-foreground">
              {columns.map((column) => (
                <th key={column} scope="col" className="px-4 py-2 font-medium">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-t border-border/60">
                <th scope="row" className="px-4 py-2.5 text-left font-semibold">
                  {row.label}
                </th>
                {row.cells.length === 1 ? (
                  <td colSpan={columns.length - 1} className="px-4 py-2.5 text-muted-foreground">
                    {row.cells[0]}
                  </td>
                ) : (
                  row.cells.map((cell, index) => (
                    <td key={index} className="px-4 py-2.5 tabular-nums">
                      {cell}
                    </td>
                  ))
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {footnote ? <p className="mt-2 text-xs text-muted-foreground">{footnote}</p> : null}
    </div>
  );
}

function buildIndividualPriceSheet(catalog: {
  retail: ReadonlyArray<{ durationDays: number; priceCents: number }>;
  onSale: boolean;
}): PriceSheetData {
  const retail = [...catalog.retail].sort((a, b) => a.durationDays - b.durationDays);
  return {
    caption: "Individual slots (price per slot)",
    columns: ["Term", "Price"],
    rows: [
      ...retail.map((offer) => ({
        label: `${offer.durationDays} days`,
        cells: [formatPlanPrice(offer.priceCents)],
      })),
      { label: "Events", cells: ["Always free"] },
    ],
    footnote: `The same price in every section. Your first post is free once your ID is reviewed: 7 days.${
      catalog.onSale ? "" : ` ${PLAN_SALES_PAUSED_NOTE}`
    }`,
  };
}

async function StreamedIndividualPriceSheet() {
  const catalog = await getCommercialCatalog();
  return <PriceSheet {...buildIndividualPriceSheet(catalog)} />;
}

function PackageSection({
  pkg,
  sheet,
  sheetSlot,
  shaded,
  children,
}: {
  pkg: PackageDetail;
  sheet: PriceSheetData;
  sheetSlot?: ReactNode;
  shaded: boolean;
  children?: ReactNode;
}) {
  const { id, icon: Icon, eyebrow, title, lede, audience, includes, notIncluded } = pkg;
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={cn("scroll-mt-24", shaded && "border-y border-border/60 bg-card/50")}
    >
      <div className="container-page grid gap-8 py-12 sm:py-16 lg:grid-cols-2 lg:gap-12">
        <Reveal>
          <span className="icon-tile h-11 w-11 rounded-2xl area-business-tile">
            <Icon aria-hidden="true" className="h-5 w-5" />
          </span>
          <p className="mt-4 text-xs font-bold text-link">{eyebrow}</p>
          <h2 id={`${id}-title`} className="section-title mt-2">
            {title}
          </h2>
          <p className="section-lede">{lede}</p>
          <h3 className="mt-6 font-semibold text-foreground">What you get</h3>
          <ul className="mt-3 space-y-2 text-sm">
            {includes.map((text) => (
              <li key={text} className="flex gap-2">
                <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-link" />
                {text}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-muted-foreground">{notIncluded}</p>
        </Reveal>
        <Reveal delay={120} className="min-w-0 space-y-4">
          {sheetSlot ?? <PriceSheet {...sheet} />}
          <div className="rounded-2xl border border-border/70 bg-background p-5">
            <h3 className="font-semibold text-foreground">Who can use it</h3>
            <ul className="mt-3 space-y-2.5 text-sm">
              {audience.map((text) => (
                <li key={text} className="flex gap-2.5">
                  <BadgeCheck
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0 text-meaning-star"
                  />
                  {text}
                </li>
              ))}
            </ul>
          </div>
          {children}
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Button asChild variant="outline" className="h-11 rounded-full">
              <Link href={pkg.cta.href} prefetch={false}>
                {pkg.cta.label}
              </Link>
            </Button>
            {pkg.id === "programmes" ? (
              <Button asChild variant="outline" className="h-11 rounded-full">
                <Link href="/organisations/register" prefetch={false}>
                  Register your institution
                </Link>
              </Button>
            ) : null}
            {pkg.id === "individual" && pkg.pricesHref ? (
              <Button asChild variant="outline" className="h-11 rounded-full">
                <Link href={pkg.pricesHref} prefetch={false}>
                  {pkg.pricesLabel}
                </Link>
              </Button>
            ) : null}
          </div>
        </Reveal>
      </div>
    </section>
  );
}

const STEPS = [
  { title: "Get verified", body: "Phone, ID and selfie, reviewed by our team or Didit. Once." },
  { title: "Create your post", body: "Photos and a short video." },
  {
    title: "Pick a plan",
    body: "30, 90 or 180 days. Pay on Ozow's secure page. No automatic renewal.",
  },
  { title: "Go live after review", body: "We review every post first." },
] as const;

const FAQ = [
  {
    q: "Is there a contract that renews automatically?",
    a: "No. Every plan is prepaid for a fixed number of days and ends on the date shown at checkout. Nothing is debited again unless you choose a new term.",
  },
  {
    q: "Can I cancel?",
    a: (
      <div className="space-y-2.5">
        <p>
          You can take your post down at any time. Apart from your first purchase, a change of mind
          is not a reason for a refund: before you pay, you agree that your slot starts as soon as
          your payment is confirmed, so the 7-day cooling-off does not apply.
        </p>
        <p>
          {`Your first purchase: if you email ${BILLING_EMAIL} from your account's email address within 5 business days after its payment is confirmed, we cancel it and refund it in full. A rejected post keeps its slot: correct it and submit it again. If we wrongly reject a post, a paid slot does not work, or the site is down for more than 24 hours in a row, we first add the days you lost; if you still ask, we refund a reasonable part of the price for those days.`}
        </p>
        <p>
          {`If you are an individual (sole traders included), you can cancel a slot or a Multi-listing package by emailing ${BILLING_EMAIL} from your account's email address. It runs for 20 more business days, then we credit its unused whole days, less a R50 fee; if that is R0 or less, nothing is paid, so cancelling a 30-day slot usually returns nothing. Closing your account counts as a request to cancel all your slots and your package. Companies and other organisations are not refunded for unused days.`}
        </p>
        <p>
          {`Billing errors and duplicate payments are refunded in full once we have checked them. Refunds are paid to the original payment method, through our payment provider's refund service, or by EFT into a bank account in your own name, within 30 days after we approve them. Your rights under the Consumer Protection Act are not affected. `}
          <Link
            href="/terms#refunds"
            prefetch={false}
            className="font-medium text-foreground underline underline-offset-2"
          >
            Refunds &amp; cancelling in the Terms
          </Link>
          .
        </p>
      </div>
    ),
  },
  {
    q: "Do you take commission?",
    a: "No. Buyers and guests contact you directly by phone or WhatsApp. We never take a cut of a sale or booking.",
  },
  {
    q: "Will you share my post on social media?",
    a: "Only if you say yes. You choose yes or no when you submit your post, and you can change it in your dashboard. With your permission, we may share it on our Facebook, Instagram, TikTok and YouTube. Sharing is our editorial choice and isn't guaranteed.",
  },
  {
    q: "Does “Supported by” mean a business is verified?",
    a: "No. It means the sponsor pays for that business’s place on VerifyMzansi. We review every poster’s ID separately, and the label is never a safety or quality endorsement.",
  },
  {
    q: "Can sponsors claim B-BBEE or ESD points?",
    a: "Recognition is assessed by your own B-BBEE verification agency. We provide your console's report of totals, but we cannot promise points.",
  },
] as const;

export default function AdvertisePage() {
  const { officialSocialLinks } = getServerPublicRuntimeConfig();
  const defaultIndividualSheet = buildIndividualPriceSheet({
    retail: RETAIL_OFFERS,
    onSale: false,
  });
  const sponsorMax = SPONSOR_PROGRAMME_PRICES[SPONSOR_PROGRAMME_PRICES.length - 1]!;

  const sheets: Record<PackageDetail["id"], PriceSheetData> = {
    individual: defaultIndividualSheet,
    "multi-listing": {
      caption: "Multi-listing price (total for the term)",
      columns: ["Live slots", ...PACKAGE_TERMS.map((days) => `${days} days`)],
      rows: PACKAGE_QUICK_SIZES.map((slots) => ({
        label: `${slots} slots`,
        cells: PACKAGE_TERMS.map((days) => formatPlanPrice(packageTotalCents(slots, days))),
      })),
      footnote: `${formatPlanPrice(PACKAGE_SLOT_PRICE_CENTS_PER_30_DAYS)} per slot per 30 days, any number from ${PACKAGE_MIN_SLOTS} to ${PACKAGE_MAX_SLOTS}. Does not renew automatically.`,
    },
    programmes: {
      caption: "Sponsor fee (total for the term)",
      columns: ["Businesses", "90 days", "180 days"],
      rows: [
        ...SPONSOR_PROGRAMME_PRICES.map((row) => ({
          label: `Up to ${row.capacity}`,
          cells: [formatPlanPrice(row.price90Cents), formatPlanPrice(row.price180Cents)],
        })),
        { label: `More than ${sponsorMax.capacity}`, cells: ["Custom proposal"] },
      ],
    },
  };

  return (
    <>
      <Header />
      <main id="main-content" className="min-h-screen scroll-mt-24 bg-background">
        {/* 1 ── Hero ─────────────────────────────────────────── */}
        <BrandSurface as="section" aria-labelledby="advertise-title">
          <div className="container-page grid items-center gap-10 pb-10 pt-6 sm:pt-8 lg:grid-cols-[minmax(0,1.1fr)_auto] lg:gap-14 lg:pb-16 lg:pt-10">
            <div className="min-w-0">
              <Breadcrumbs items={[{ label: "Advertise" }]} tone="inverse" />
              <h1
                id="advertise-title"
                className="mt-4 font-display text-[2.1rem] font-extrabold leading-[1.06] tracking-[-0.03em] text-white sm:text-5xl"
              >
                Get seen by local buyers who{" "}
                <span className="gold-shine text-brand-gold-300">
                  know who they are dealing with.
                </span>
              </h1>
              <p className="mt-4 max-w-xl text-base leading-7 text-white/75 sm:text-lg sm:leading-8">
                Every poster&rsquo;s ID is reviewed, and every post is reviewed before it goes live.
              </p>
              <div className="mt-7 flex flex-col gap-3 sm:flex-row">
                <Button
                  asChild
                  size="lg"
                  variant="trust-gold"
                  className={cn("h-12 rounded-full px-6", brandGoldButtonClassName)}
                >
                  <Link href="/post/create" prefetch={false}>
                    Post for free
                  </Link>
                </Button>
                <Button
                  asChild
                  size="lg"
                  variant="outline"
                  className={cn("h-12 rounded-full px-6", brandOutlineButtonClassName)}
                >
                  <Link href="/pricing" prefetch={false}>
                    See plans
                  </Link>
                </Button>
              </div>
              <ul className="mt-6 flex flex-wrap gap-2 text-sm text-white/85">
                {[
                  { icon: Video, text: "Photos and a short video" },
                  { icon: MessageCircle, text: "Direct contact, no commission" },
                ].map(({ icon: Icon, text }) => (
                  <li
                    key={text}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5"
                  >
                    <Icon aria-hidden="true" className="h-4 w-4 text-brand-gold-300" />
                    {text}
                  </li>
                ))}
              </ul>
            </div>
            <div className="hidden lg:block">
              <VerificationEmblem size="md" />
            </div>
          </div>
        </BrandSurface>

        {/* 1b ── Video ────────────────────────────────── */}
        <section
          id="video"
          aria-labelledby="advertise-video-title"
          className="container-page scroll-mt-24 py-12 sm:py-16"
        >
          <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] lg:gap-16">
            <Reveal>
              <p className="text-xs font-bold text-link">Video</p>
              <h2 id="advertise-video-title" className="section-title mt-2">
                A short video sells what a photo can&rsquo;t
              </h2>
              <p className="section-lede">
                Every post can carry photos and a short video. Buyers see the real thing, hear you,
                and know what to expect before they pick up the phone.
              </p>
              <ul className="mt-6 grid gap-3">
                {VIDEO_POINTS.map(({ icon: Icon, title, body }) => (
                  <SpotlightCard
                    as="li"
                    key={title}
                    className="flex gap-4 rounded-2xl border border-border/70 bg-card p-4 elev-xs"
                  >
                    <span className="icon-tile h-11 w-11 rounded-2xl bg-meaning-star/15 text-meaning-star">
                      <Icon aria-hidden="true" className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="font-body text-base font-bold text-foreground">{title}</h3>
                      <p className="mt-0.5 text-sm leading-6 text-muted-foreground">{body}</p>
                    </div>
                  </SpotlightCard>
                ))}
              </ul>
              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <Button asChild variant="outline" className="h-11 rounded-full">
                  <Link href="/post/create" prefetch={false}>
                    Post with a video
                  </Link>
                </Button>
                <p className="self-center text-sm text-muted-foreground">
                  Videos are reviewed with the rest of your post before it goes live.
                </p>
              </div>
            </Reveal>
            <Reveal delay={150}>
              <LiveVideoShowcase />
            </Reveal>
          </div>
        </section>

        {/* 2 ── Why post here ───────────────────────────────── */}
        <section aria-labelledby="advertise-why-title" className="container-page py-12 sm:py-16">
          <div className="max-w-2xl">
            <p className="text-xs font-bold text-link">Why post here</p>
            <h2 id="advertise-why-title" className="section-title mt-2">
              People buy from people they trust
            </h2>
            <p className="section-lede">
              Most online classifieds leave buyers guessing who is behind a post. Here, the person
              behind every post has been reviewed, and that gives buyers a reason to choose you.
            </p>
          </div>
          <Reveal>
            <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {BENEFITS.map(({ icon: Icon, title, body }) => (
                <SpotlightCard
                  as="li"
                  key={title}
                  className="rounded-2xl border border-border/70 bg-card p-5 elev-xs"
                >
                  <span className="icon-tile h-11 w-11 rounded-2xl bg-meaning-star/15 text-meaning-star">
                    <Icon aria-hidden="true" className="h-5 w-5" />
                  </span>
                  <h3 className="mt-4 font-body text-base font-bold text-foreground">{title}</h3>
                  <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{body}</p>
                </SpotlightCard>
              ))}
            </ul>
          </Reveal>
        </section>

        {/* 3 ── Which one is for you ── */}
        <section
          id="packages"
          aria-labelledby="advertise-ways-title"
          className="scroll-mt-24 border-y border-border/60 bg-card/50"
        >
          <div className="container-page py-12 sm:py-16">
            <h2 id="advertise-ways-title" className="section-title">
              Which one is for you?
            </h2>
            <p className="section-lede">
              Three ways to advertise. Pick the one that matches what you do, then read the full
              details below.
            </p>
            <Reveal>
              <ul className="mt-8 grid gap-4 lg:grid-cols-3">
                {PACKAGES.map(({ id, icon: Icon, name, who }) => (
                  <SpotlightCard
                    as="li"
                    key={id}
                    className="flex flex-col rounded-3xl border border-border/70 bg-background p-5 elev-xs sm:p-6"
                  >
                    <span className="icon-tile h-11 w-11 rounded-2xl area-business-tile">
                      <Icon aria-hidden="true" className="h-5 w-5" />
                    </span>
                    <h3 className="mt-4 font-display text-xl font-bold text-foreground">{name}</h3>
                    <p className="mt-1 flex-1 text-sm leading-6 text-muted-foreground">{who}</p>
                    <Button asChild variant="outline" className="mt-5 h-11 w-full rounded-full">
                      <Link href={`#${id}`} prefetch={false}>
                        Full details of {name}
                        <ArrowRight aria-hidden="true" className="ml-1.5 h-4 w-4" />
                      </Link>
                    </Button>
                  </SpotlightCard>
                ))}
              </ul>
            </Reveal>
          </div>
        </section>

        {/* 4 ── The three packages in full ──────────────────── */}
        {PACKAGES.map((pkg, index) => (
          <PackageSection
            key={pkg.id}
            pkg={pkg}
            sheet={sheets[pkg.id]}
            sheetSlot={
              pkg.id === "individual" ? (
                <Suspense fallback={<PriceSheet {...defaultIndividualSheet} />}>
                  <StreamedIndividualPriceSheet />
                </Suspense>
              ) : undefined
            }
            shaded={index % 2 === 1}
          />
        ))}

        {/* 5 ── Where your post appears ─────────────────────── */}
        <section
          aria-labelledby="advertise-areas-title"
          className="border-y border-border/60 bg-card/50"
        >
          <div className="container-page py-12 sm:py-16">
            <h2 id="advertise-areas-title" className="section-title">
              Where your post appears
            </h2>
            <Reveal>
              <ul className="mt-7 grid gap-4 md:grid-cols-3">
                {AREAS.map(({ icon: Icon, tile, name, body, href, browse }) => (
                  <SpotlightCard
                    as="li"
                    key={name}
                    className="flex flex-col rounded-2xl border border-border/70 bg-background p-5"
                  >
                    <div className="flex items-center gap-3">
                      <span className={cn("icon-tile h-11 w-11 rounded-2xl", tile)}>
                        <Icon aria-hidden="true" className="h-5 w-5" />
                      </span>
                      <h3 className="font-display text-lg font-bold text-foreground">{name}</h3>
                    </div>
                    <p className="mt-3 flex-1 text-sm leading-6 text-muted-foreground">{body}</p>
                    <div className="mt-4 flex flex-wrap gap-x-4">
                      <Link
                        href={href}
                        prefetch={false}
                        className="inline-flex min-h-11 items-center text-sm font-semibold text-link underline-offset-4 hover:underline"
                      >
                        Post here
                      </Link>
                      <Link
                        href={browse}
                        prefetch={false}
                        className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                      >
                        Browse {name}
                      </Link>
                    </div>
                  </SpotlightCard>
                ))}
              </ul>
            </Reveal>
          </div>
        </section>

        {/* 5b ── Our social media ────────────────────────────── */}
        <section aria-labelledby="advertise-social-title" className="container-page py-12 sm:py-16">
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:gap-14">
            <div className="max-w-2xl">
              <h2 id="advertise-social-title" className="section-title">
                Get seen on our social media too
              </h2>
              <p className="section-lede">
                With your permission, we share posts on our Facebook, Instagram, TikTok and YouTube:
                businesses, products and services, stays, tourism, events and markets.
              </p>
              <ul className="mt-5 list-disc space-y-2 pl-5 text-sm leading-6 text-muted-foreground">
                <li>
                  You choose yes or no when you submit your post, and you can change it in your
                  dashboard.
                </li>
                <li>Sharing is our editorial choice and isn&rsquo;t guaranteed.</li>
                {SHOW_ADVERTISE_YOUTUBE_LINE ? (
                  <li>
                    On YouTube, our presenter interviews clients about their businesses, products
                    and services, and we run programmes on tourism, business, events and markets.
                  </li>
                ) : null}
              </ul>
              <Link
                href={PROPOSAL_HREF}
                prefetch={false}
                className="mt-4 inline-flex min-h-11 items-center text-sm font-semibold text-link underline underline-offset-4"
              >
                Interviews and proposals: contact us
              </Link>
            </div>
            <OfficialSocialLinks
              links={officialSocialLinks}
              tone="light"
              headingLevel={3}
              className="surface-card self-start p-5 sm:p-6"
            />
          </div>
        </section>

        {/* 6 ── What we review, and what we don't ─────────────── */}
        <section aria-labelledby="advertise-checks-title" className="container-page py-12 sm:py-16">
          <h2 id="advertise-checks-title" className="section-title">
            What we review — and what we don&rsquo;t
          </h2>
          <div className="mt-7 grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-brand-green/30 bg-brand-green/[0.05] p-5">
              <h3 className="font-semibold text-foreground">We review</h3>
              <ul className="mt-3 space-y-2 text-sm">
                {CHECKS.yes.map((text) => (
                  <li key={text} className="flex gap-2">
                    <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-link" />
                    {text}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-2xl border border-border/70 p-5">
              <h3 className="font-semibold text-foreground">We don&rsquo;t</h3>
              <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
                {CHECKS.no.map((text) => (
                  <li key={text} className="flex gap-2">
                    <X aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                    {text}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <Link
            href="/trust-safety#badges"
            prefetch={false}
            className="mt-4 inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
          >
            What each badge means
          </Link>
        </section>

        {/* 8 ── Sample report (sponsor programme) ──── */}
        <section aria-labelledby="advertise-report-title">
          <div className="container-page py-12 sm:py-16">
            <h2 id="advertise-report-title" className="section-title">
              What a sponsor report looks like
            </h2>
            <figure className="mt-7 max-w-3xl rounded-2xl border border-border/70 bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 font-semibold">
                  <BarChart3 aria-hidden="true" className="h-5 w-5 text-link" />
                  Report of totals
                </p>
                <span className="rounded-full bg-muted px-2.5 py-1 text-[13px] font-bold text-foreground">
                  Example — not real results
                </span>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ["Businesses activated", "21 of 25"],
                  ["Live profiles", "19"],
                  ["Profile views", "1,240"],
                  ["Unique contact clicks", "86"],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-xl bg-muted/60 p-3">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="font-display text-xl font-bold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <figcaption className="mt-4 text-xs leading-5 text-muted-foreground">
                Known limitations: views and clicks are counted on VerifyMzansi only. A click on
                &ldquo;Call&rdquo; or &ldquo;WhatsApp&rdquo; is not a confirmed enquiry or sale, and
                visitors who block tracking are not counted.
              </figcaption>
            </figure>
          </div>
        </section>

        {/* 9 ── How it works ────────────────────────────────── */}
        <section aria-labelledby="advertise-steps-title" className="container-page py-12 sm:py-16">
          <h2 id="advertise-steps-title" className="section-title">
            How it works
          </h2>
          <ol className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((step, index) => (
              <SpotlightCard
                as="li"
                key={step.title}
                className="flex gap-4 rounded-2xl border border-border/70 p-4 sm:flex-col sm:gap-0 sm:p-5"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-50 font-display text-sm font-bold text-teal-800 ring-1 ring-teal-500/40 dark:bg-teal-950/40 dark:text-teal-200">
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <h3 className="font-body text-base font-bold text-foreground sm:mt-4">
                    {step.title}
                  </h3>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">{step.body}</p>
                </div>
              </SpotlightCard>
            ))}
          </ol>
        </section>

        {/* 10 ── FAQ ─────────────────────────────────────────── */}
        <section aria-labelledby="advertise-faq-title" className="container-page pb-12 sm:pb-16">
          <h2 id="advertise-faq-title" className="section-title">
            Questions
          </h2>
          <div className="mt-6 max-w-3xl divide-y divide-border/60 rounded-2xl border border-border/70">
            {FAQ.map(({ q, a }) => (
              <details key={q} className="group">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  {q}
                  <ChevronDown
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
                  />
                </summary>
                <div className="px-4 pb-4 text-sm leading-6 text-muted-foreground">{a}</div>
              </details>
            ))}
          </div>
        </section>

        {/* 11 ── Final call to action ───────────────────────── */}
        <BrandSurface as="section" aria-labelledby="advertise-final-title">
          <div className="container-page flex flex-col gap-6 py-12 sm:py-14 md:flex-row md:items-center md:justify-between">
            <div className="max-w-xl">
              <h2
                id="advertise-final-title"
                className="font-display text-3xl font-extrabold tracking-tight text-white"
              >
                Ready when you are.
              </h2>
              <p className="mt-2 text-white/75">
                Your first post is free once your ID is reviewed: 7 days. Organisations can email{" "}
                <a
                  className="font-semibold text-brand-gold-300 underline-offset-4 hover:underline"
                  href={`mailto:${HELLO_CONTACT_EMAIL}`}
                >
                  {HELLO_CONTACT_EMAIL}
                </a>
                .
              </p>
            </div>
            <div className="flex shrink-0 flex-col gap-3 sm:flex-row">
              <Button
                asChild
                size="lg"
                variant="trust-gold"
                className={cn("h-12 rounded-full px-6", brandGoldButtonClassName)}
              >
                <Link href="/post/create" prefetch={false}>
                  Post for free
                </Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className={cn("h-12 rounded-full px-6", brandOutlineButtonClassName)}
              >
                <Link href={PROPOSAL_HREF} prefetch={false}>
                  <Users aria-hidden="true" className="mr-1.5 h-4 w-4" />
                  Talk to us about sponsoring
                </Link>
              </Button>
            </div>
          </div>
        </BrandSurface>
      </main>
      <Footer showPostBand={false} />
    </>
  );
}
