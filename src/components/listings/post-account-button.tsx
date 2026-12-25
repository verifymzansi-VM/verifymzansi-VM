"use client";

import Link from "next/link";
import { Check, Megaphone, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { SubscribeButton } from "@/components/billing/subscribe-button";
import {
  formatDurationDays,
  formatPlanPrice,
  formatThirtyDayEquivalent,
  getPlanCheckoutId,
  getPlanFeatureItems,
  PLANS,
} from "@/lib/constants/pricing";
import { AREA_LABELS, type MarketplaceArea } from "@/types/enums";

type PostAccountButtonProps = {
  accountTitle: string;
  /** The section the new post goes in (a business posts to Tourism & Events). */
  area: MarketplaceArea;
  postHref: string;
  /** Empty slots the owner already has that cover `area`. */
  emptySlots: number;
  /** Where to post a free post type (an event), which never needs a slot. */
  freePostHref?: string;
};

/** The price period under a package's price: "30 days", or "90 days · R69 per 30 days". */
function planPeriodLabel(priceCents: number, durationDays: number): string {
  const perThirty = formatThirtyDayEquivalent(priceCents, durationDays);
  const period = formatDurationDays(durationDays);
  return perThirty ? `${period} · ${perThirty} per 30 days` : period;
}

export function PostAccountButton({
  accountTitle,
  area,
  postHref,
  emptySlots,
  freePostHref,
}: PostAccountButtonProps) {
  const trigger = (
    <>
      <Megaphone aria-hidden="true" className="h-3.5 w-3.5" />
      New tourism post
    </>
  );
  const buttonProps = {
    variant: "ghost" as const,
    size: "sm" as const,
    className: "h-11 gap-1.5 px-3",
    title: `New tourism post from ${accountTitle}`,
  };

  // The owner has room already: go straight to the form, no packages.
  if (emptySlots > 0) {
    return (
      <Button asChild {...buttonProps}>
        <Link href={postHref} prefetch={false} aria-label={`New tourism post from ${accountTitle}`}>
          {trigger}
        </Link>
      </Button>
    );
  }

  const plans = PLANS.filter((plan) => plan.area === area);
  const section = AREA_LABELS[area];

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button {...buttonProps} aria-label={`New tourism post from ${accountTitle}`}>
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
        <DialogHeader className="pr-8">
          <DialogTitle>No empty slot for {section}</DialogTitle>
          <DialogDescription>
            Every slot you have that covers {section} is in use. Add a slot to post from{" "}
            {accountTitle}, or end a live post to free one.
          </DialogDescription>
        </DialogHeader>

        {freePostHref ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-green/40 bg-brand-green/5 px-4 py-3 text-sm">
            <span>Events are free and don&apos;t need a slot.</span>
            <Button asChild variant="outline" size="sm">
              <Link href={freePostHref} prefetch={false}>
                Post a free event
              </Link>
            </Button>
          </div>
        ) : null}

        <div className="rounded-lg border">
          <div className="hidden grid-cols-[1.1fr_0.9fr_1fr] gap-4 border-b bg-muted/40 px-4 py-3 text-xs font-semibold uppercase text-muted-foreground md:grid">
            <span>Slot</span>
            <span>Price</span>
            <span>Pay</span>
          </div>

          <div className="divide-y">
            {plans.map((plan) => (
              <div
                key={`${plan.area}-${plan.tier}`}
                className="grid gap-4 px-4 py-4 md:grid-cols-[1.1fr_0.9fr_1fr] md:items-start"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <p className="font-display text-base font-semibold">{plan.name}</p>
                    {plan.tier === "growth" && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-brand-green px-2 py-0.5 text-[10px] font-semibold uppercase text-white">
                        <Sparkles aria-hidden="true" className="h-3 w-3" />
                        Popular
                      </span>
                    )}
                  </div>
                  <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                    {getPlanFeatureItems(plan)
                      .slice(0, 4)
                      .map((feature) => (
                        <li key={feature.text} className="flex items-start gap-2">
                          <Check
                            aria-hidden="true"
                            className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-brand-green"
                          />
                          <span>{feature.text}</span>
                        </li>
                      ))}
                  </ul>
                </div>

                <div>
                  <p className="text-xs font-semibold uppercase text-muted-foreground md:hidden">
                    Price
                  </p>
                  <p className="font-display text-2xl font-bold">
                    {formatPlanPrice(plan.priceCents)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {planPeriodLabel(plan.priceCents, plan.durationDays)}
                  </p>
                </div>

                <SubscribeButton
                  planId={getPlanCheckoutId(plan)}
                  planName={plan.name}
                  priceCents={plan.priceCents}
                  isPopular={plan.tier === "growth"}
                />
              </div>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
