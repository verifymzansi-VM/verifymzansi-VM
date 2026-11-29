"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import {
  Building2,
  Check,
  Landmark,
  Layers,
  ShoppingBag,
  TreePalm,
  User,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  formatPlanPrice,
  formatThirtyDayEquivalent,
  getRetailSavingsCents,
  SPONSOR_PROGRAMME_ADMINS,
  SPONSOR_PROGRAMME_PRICES,
} from "@/lib/constants/pricing";
import { INDIVIDUAL_SLOT_LIMIT, POSTS_PER_SLOT_PER_30_DAYS } from "@/lib/billing/slot-checkout";
import {
  PACKAGE_MAX_SLOTS,
  PACKAGE_MIN_SLOTS,
  PACKAGE_POSTS_PER_SLOT_PER_30_DAYS,
  PACKAGE_SLOT_PRICE_CENTS_PER_30_DAYS,
  PACKAGE_TERMS,
  packageTotalCents,
} from "@/lib/billing/slot-packages";
import { editAllowanceForDays } from "@/lib/posting/package-rules";
import { CURRENT_MAX_APPROVED_CONTENT_EDITS } from "@/lib/posting/current-edit-policy";
import { cn } from "@/lib/utils";
import type { MarketplaceArea, RetailPlanTier } from "@/types/enums";

export interface RetailPricingOffer {
  tier: RetailPlanTier;
  label: string;
  priceCents: number;
  durationDays: number;
  promoLabel: string;
  compareAtCents?: number;
  planIds: Record<MarketplaceArea, string>;
}

type OfferTab = "individual" | "multi-listing" | "sponsors";

const TAB_DETAILS: Record<OfferTab, { label: string; prefix?: string; icon: LucideIcon }> = {
  individual: { label: "Individual", icon: User },
  "multi-listing": { label: "Multi-listing", icon: Layers },
  // "Business Sponsors", as the Business Sponsors page names them; "Sponsors" on phones.
  sponsors: { label: "Sponsors", prefix: "Business", icon: Landmark },
};

/** The sponsor proposal form (Advertise's "Request a sponsor proposal" link). */
const SPONSOR_PROPOSAL_HREF = "/contact?topic=organisation_proposal";

const MULTI_LISTING_EXAMPLE_SLOTS = 10;

const linkClass =
  "rounded-sm font-semibold text-brand-green-700 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-brand-gold-300";

const cardButtonClass = "h-11 w-full rounded-full";

function editsText(count: number) {
  return `${count} approved edits per post`;
}

function Bullet({ children, strong }: { children: ReactNode; strong?: boolean }) {
  return (
    <li
      className={cn(
        "flex items-start gap-2.5 text-sm leading-5",
        strong
          ? "font-semibold text-brand-green-700 dark:text-brand-gold-300"
          : "text-foreground/85"
      )}
    >
      <span className="mt-px flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-brand-green/15 text-brand-green-700 dark:bg-brand-green/20 dark:text-brand-gold-300">
        <Check aria-hidden="true" className="h-3 w-3" strokeWidth={3} />
      </span>
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/** "Market, Business or Tourism" with the three section icons. */
function SectionsBullet() {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span>Market, Business or Tourism</span>
      <span aria-hidden="true" className="inline-flex gap-1.5">
        <ShoppingBag className="h-3.5 w-3.5 text-brand-green-700 dark:text-brand-gold-300" />
        <Building2 className="h-3.5 w-3.5 text-brand-blue-700 dark:text-brand-blue-300" />
        <TreePalm className="h-3.5 w-3.5 text-teal-700 dark:text-teal-300" />
      </span>
    </span>
  );
}

/**
 * One offer card (the billing page's card look): title, big price, a small
 * sub-line, check-mark bullets and a button. The 90-day term is highlighted.
 */
function OfferCard({
  testId,
  title,
  price,
  pricePrefix,
  priceSuffix,
  subline,
  bullets,
  action,
  highlighted = false,
  tone = "default",
}: {
  testId: string;
  title: string;
  price: string;
  pricePrefix?: string;
  priceSuffix?: string;
  subline: ReactNode;
  bullets: ReactNode;
  action: ReactNode;
  highlighted?: boolean;
  tone?: "default" | "events";
}) {
  const events = tone === "events";
  // Words ("Price on request") take a smaller size than a rand amount.
  const wordy = /[a-z]{4}/i.test(price) && price.length > 6;
  return (
    <article
      data-testid={testId}
      className={cn(
        // The highlighted card sits taller via margin, not a transform, so the
        // hover lift doesn't fight a resting offset.
        "spotlight flex min-w-0 flex-col rounded-3xl border p-5 text-card-foreground sm:p-6",
        highlighted
          ? "border-brand-green-600/70 bg-card ring-4 ring-brand-green/10 elev-lg dark:border-brand-green-500/70 lg:-mt-2"
          : events
            ? "border-dashed border-teal-300/70 bg-teal-50/50 elev-xs dark:border-teal-800/70 dark:bg-teal-950/20"
            : "border-border/70 bg-card elev-xs"
      )}
    >
      <h3
        className={cn(
          "font-body text-base font-semibold",
          events ? "text-teal-700 dark:text-teal-300" : "text-foreground"
        )}
      >
        {title}
      </h3>
      <p className="mt-2 flex flex-wrap items-baseline gap-x-1.5">
        {pricePrefix ? (
          <span className="text-sm font-semibold text-muted-foreground">{pricePrefix}</span>
        ) : null}
        <span
          data-testid="retail-offer-price"
          className={cn(
            "font-display font-extrabold leading-none tracking-tight text-foreground",
            wordy ? "text-[1.9rem]" : "text-[2.6rem]"
          )}
        >
          {price}
        </span>
        {priceSuffix ? (
          <span className="text-sm font-semibold text-muted-foreground">{priceSuffix}</span>
        ) : null}
      </p>
      <p className="mt-1.5 min-h-5 text-xs font-medium text-muted-foreground">{subline}</p>
      <ul
        className={cn(
          "mt-5 flex-1 space-y-2.5 border-t pt-5",
          events ? "border-teal-200/70 dark:border-teal-900/60" : "border-border/60"
        )}
      >
        {bullets}
      </ul>
      <div className="mt-6">{action}</div>
    </article>
  );
}

function FootNote({ children }: { children: ReactNode }) {
  return <p className="mt-6 text-center text-sm leading-6 text-muted-foreground">{children}</p>;
}

function IndividualPanel({
  offers,
  onSale,
  onShowPackages,
}: {
  offers: RetailPricingOffer[];
  onSale: boolean;
  onShowPackages?: () => void;
}) {
  return (
    <div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:gap-5">
        {offers.map((offer) => {
          const term = `${offer.durationDays} days`;
          const highlighted = offer.tier === "quarter";
          // An Individual slot works in every section, so every section's
          // plan id names the same plan; any one of them is the slot's link.
          const planId = offer.planIds.MZANSI_MARKET;
          const perThirtyDays = formatThirtyDayEquivalent(offer.priceCents, offer.durationDays);
          const savings = offer.tier !== "month" ? getRetailSavingsCents(offer) : 0;
          return (
            <OfferCard
              key={offer.tier}
              testId={`retail-offer-${offer.tier}`}
              title={term}
              price={formatPlanPrice(offer.priceCents)}
              subline={perThirtyDays ? `${perThirtyDays} per 30 days` : "Paid once"}
              highlighted={highlighted}
              bullets={
                <>
                  <Bullet>1 live post at a time</Bullet>
                  <Bullet>10 photos and 1 video</Bullet>
                  <Bullet>{`Up to ${POSTS_PER_SLOT_PER_30_DAYS} posts per 30 days`}</Bullet>
                  <Bullet>{editsText(editAllowanceForDays(offer.durationDays))}</Bullet>
                  <Bullet>
                    <SectionsBullet />
                  </Bullet>
                  {savings > 0 ? (
                    <Bullet strong>Save {formatPlanPrice(savings)} vs. 30-day plans</Bullet>
                  ) : null}
                </>
              }
              action={
                // Checkout always confirms dates, slots and renewal before payment.
                onSale && planId ? (
                  <Button
                    asChild
                    variant={highlighted ? "trust-verified" : "outline"}
                    className={cardButtonClass}
                  >
                    <Link href={`/billing/checkout?plan=${planId}`}>Choose {term}</Link>
                  </Button>
                ) : (
                  <Button variant="outline" className={cardButtonClass} disabled>
                    Opens soon
                  </Button>
                )
              }
            />
          );
        })}

        <OfferCard
          testId="free-events"
          tone="events"
          title="Events"
          price="Free"
          subline="Live until the event ends"
          bullets={
            <>
              <Bullet>No slot needed</Bullet>
              <Bullet>Moderated, fair use</Bullet>
              <Bullet>{editsText(CURRENT_MAX_APPROVED_CONTENT_EDITS)}</Bullet>
            </>
          }
          action={
            <Button asChild variant="outline" className={cardButtonClass}>
              <Link href="/post/create-tourism?type=event">Post an event</Link>
            </Button>
          }
        />
      </div>

      <FootNote>
        {`Hold up to ${INDIVIDUAL_SLOT_LIMIT} slots at a time.`}
        {onShowPackages ? (
          <>
            {" "}
            <button type="button" onClick={onShowPackages} className={linkClass}>
              Need {PACKAGE_MIN_SLOTS} or more?
            </button>
          </>
        ) : null}
        {onSale ? null : (
          <span className="block">Paid slots open soon; your first post and events are free.</span>
        )}
      </FootNote>
    </div>
  );
}

/** Shown only while packages are on sale (PACKAGES_ON_SALE). */
function MultiListingPanel() {
  return (
    <div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3 lg:gap-5">
        {PACKAGE_TERMS.map((days) => {
          const highlighted = days === 90;
          const term = `${days} days`;
          return (
            <OfferCard
              key={days}
              testId={`package-offer-${days}`}
              title={term}
              pricePrefix="From"
              price={formatPlanPrice(packageTotalCents(PACKAGE_MIN_SLOTS, days))}
              subline={`${formatPlanPrice(PACKAGE_SLOT_PRICE_CENTS_PER_30_DAYS)} per slot per 30 days`}
              highlighted={highlighted}
              bullets={
                <>
                  <Bullet>{`${PACKAGE_MIN_SLOTS} to ${PACKAGE_MAX_SLOTS} slots, 1 live post each`}</Bullet>
                  <Bullet>10 photos and 1 video per post</Bullet>
                  <Bullet>{`Up to ${PACKAGE_POSTS_PER_SLOT_PER_30_DAYS} posts go live per slot per 30 days`}</Bullet>
                  <Bullet>{editsText(editAllowanceForDays(days))}</Bullet>
                  <Bullet>All slots end together</Bullet>
                  <Bullet strong>
                    {`Example: ${MULTI_LISTING_EXAMPLE_SLOTS} slots = ${formatPlanPrice(packageTotalCents(MULTI_LISTING_EXAMPLE_SLOTS, days))}`}
                  </Bullet>
                </>
              }
              action={
                <Button
                  asChild
                  variant={highlighted ? "trust-verified" : "outline"}
                  className={cardButtonClass}
                >
                  <Link href="/pricing/multi-listing">Choose {term}</Link>
                </Button>
              }
            />
          );
        })}
      </div>
      <FootNote>
        {`ID review first. One package per account. For 1 to ${INDIVIDUAL_SLOT_LIMIT} posts, Individual slots suit better.`}
      </FootNote>
    </div>
  );
}

/** What every sponsor programme includes (Advertise's sponsor package). */
function SponsorIncludes() {
  return (
    <>
      <Bullet>A branded programme showcase</Bullet>
      <Bullet>A &ldquo;Supported by&rdquo; label, with your written permission</Bullet>
      <Bullet>An activity summary every 30 days and a term-end report</Bullet>
      <Bullet>{`Up to ${SPONSOR_PROGRAMME_ADMINS} administrators approve who joins`}</Bullet>
    </>
  );
}

const sponsorAction = (
  <Button asChild variant="outline" className={cardButtonClass}>
    <Link href={SPONSOR_PROPOSAL_HREF}>Request a proposal</Link>
  </Button>
);

/**
 * Shown only while the sponsor offer is on (SHOW_SPONSOR_OFFER). The fees are
 * published with the package prices (PACKAGES_ON_SALE), as on Advertise;
 * otherwise the fee is set by written proposal.
 */
function SponsorsPanel({ showPrices }: { showPrices: boolean }) {
  const largest = SPONSOR_PROGRAMME_PRICES[SPONSOR_PROGRAMME_PRICES.length - 1]!;
  return (
    <div>
      {showPrices ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-5">
          {SPONSOR_PROGRAMME_PRICES.map((row) => (
            <OfferCard
              key={row.capacity}
              testId={`sponsor-offer-${row.capacity}`}
              title={`Up to ${row.capacity} businesses`}
              price={formatPlanPrice(row.price90Cents)}
              priceSuffix="for 90 days"
              subline={`${formatPlanPrice(row.price180Cents)} for 180 days`}
              bullets={
                <>
                  <Bullet>{`A free profile for up to ${row.capacity} businesses`}</Bullet>
                  <SponsorIncludes />
                </>
              }
              action={sponsorAction}
            />
          ))}
          <OfferCard
            testId="sponsor-offer-custom"
            title={`More than ${largest.capacity} businesses`}
            price="Price on request"
            subline="Custom proposal"
            bullets={
              <>
                <Bullet>Everything the other programmes include</Bullet>
                <Bullet>The fee is set in a written proposal</Bullet>
              </>
            }
            action={sponsorAction}
          />
        </div>
      ) : (
        <div className="mx-auto max-w-sm">
          <OfferCard
            testId="sponsor-offer-custom"
            title="Business Sponsor programme"
            price="Price on request"
            subline="By written proposal"
            bullets={
              <>
                <Bullet>A free profile for each business you support</Bullet>
                <SponsorIncludes />
              </>
            }
            action={sponsorAction}
          />
        </div>
      )}
      <FootNote>
        For chambers, municipalities, development programmes and companies. Each business owner
        still passes our ID review.{" "}
        <Link href="/advertise#programmes" className={linkClass}>
          What a programme includes
        </Link>
      </FootNote>
    </div>
  );
}

/**
 * The offers on the pricing and billing pages (owner's redesign of 28 November
 * 2026): one tab per offer on sale (Individual, Multi-listing, Business
 * sponsors), each shown as cards in the billing card look. Billing rules
 * (renewal, expiry, refunds) live once in `BillingFaq`.
 */
export function PricingOffers({
  offers,
  onSale,
  showMultiListing,
  showSponsors = false,
  renewalNote = false,
}: {
  offers: RetailPricingOffer[];
  onSale: boolean;
  /** Packages are on sale (PACKAGES_ON_SALE). */
  showMultiListing: boolean;
  /** The sponsor offer is on (SHOW_SPONSOR_OFFER); its fees show with `showMultiListing`. */
  showSponsors?: boolean;
  /** Add "Nothing renews automatically" (for pages whose hero does not say it). */
  renewalNote?: boolean;
}) {
  const tabs: OfferTab[] = [
    "individual",
    ...(showMultiListing ? (["multi-listing"] as const) : []),
    ...(showSponsors ? (["sponsors"] as const) : []),
  ];
  const [active, setActive] = useState<OfferTab>("individual");
  const tabRefs = useRef<Partial<Record<OfferTab, HTMLButtonElement | null>>>({});
  const showTabs = tabs.length > 1;

  const select = (tab: OfferTab, focus = false) => {
    setActive(tab);
    if (focus) tabRefs.current[tab]?.focus();
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = tabs.indexOf(active);
    const next =
      event.key === "ArrowRight"
        ? tabs[(index + 1) % tabs.length]
        : event.key === "ArrowLeft"
          ? tabs[(index - 1 + tabs.length) % tabs.length]
          : event.key === "Home"
            ? tabs[0]
            : event.key === "End"
              ? tabs[tabs.length - 1]
              : undefined;
    if (!next) return;
    event.preventDefault();
    select(next, true);
  };

  const panel =
    active === "multi-listing" && showMultiListing ? (
      <MultiListingPanel />
    ) : active === "sponsors" && showSponsors ? (
      <SponsorsPanel showPrices={showMultiListing} />
    ) : (
      <IndividualPanel
        offers={offers}
        onSale={onSale}
        onShowPackages={showMultiListing ? () => select("multi-listing", true) : undefined}
      />
    );

  return (
    <div className="mx-auto max-w-6xl">
      {showTabs ? (
        <>
          <div
            role="tablist"
            aria-label="Offers"
            className={cn(
              "mx-auto grid w-full gap-1 rounded-full border border-border/70 bg-card p-1 elev-xs",
              tabs.length === 3 ? "max-w-lg grid-cols-3" : "max-w-sm grid-cols-2"
            )}
          >
            {tabs.map((tab) => {
              const { label, prefix, icon: Icon } = TAB_DETAILS[tab];
              const selected = tab === active;
              return (
                <button
                  key={tab}
                  ref={(node) => {
                    tabRefs.current[tab] = node;
                  }}
                  id={`offer-tab-${tab}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  // Only the selected tab's panel is rendered.
                  aria-controls={selected ? `offer-panel-${tab}` : undefined}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => select(tab)}
                  onKeyDown={onTabKeyDown}
                  className={cn(
                    "inline-flex h-11 min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[13px] font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm",
                    selected
                      ? "bg-brand-green-600 text-white shadow-sm dark:bg-brand-green-500 dark:text-brand-green-950"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  )}
                >
                  <Icon className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden="true" />
                  <span>
                    {prefix ? <span className="hidden sm:inline">{prefix}</span> : null}
                    {prefix ? ` ${label}` : label}
                  </span>
                </button>
              );
            })}
          </div>
          <div
            id={`offer-panel-${active}`}
            role="tabpanel"
            aria-labelledby={`offer-tab-${active}`}
            className="mt-8"
          >
            {panel}
          </div>
        </>
      ) : (
        panel
      )}

      <p className="mt-2 text-center text-xs leading-5 text-muted-foreground">
        {renewalNote ? "Prices in ZAR. Nothing renews automatically. " : "Prices in ZAR. "}
        <a
          href="#billing-faq"
          className="rounded-sm font-medium text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          How billing works
        </a>
      </p>
    </div>
  );
}
