import Link from "next/link";
import { ArrowRight } from "lucide-react";
import "@/styles/home.css";

import { BUSINESS_STICKER_SUMMARIES } from "@/components/trust/business-stickers";
import { TrustPatchArt } from "@/components/trust/trust-patch";
import { GetAppCard } from "@/components/pwa/get-app-card";
import { Button } from "@/components/ui/button";

const STEPS = [
  "Get your ID reviewed once — your first post is free for 7 days.",
  "Add photos or a short video. We review every post before it goes live.",
  "Buyers call, WhatsApp or message you directly. We take zero commission.",
] as const;

const LINKS = [
  { href: "/about", label: "About us" },
  { href: "/pricing", label: "Pricing" },
  { href: "/advertise", label: "Advertise" },
  { href: "/help/business-verification", label: "How we check businesses" },
  { href: "/trust-safety", label: "Trust & Safety" },
  { href: "/safety", label: "Safety Centre" },
] as const;

const linkClass = "underline-offset-4 transition-colors hover:text-link hover:underline";

/** Homepage intro under the rails: what VerifyMzansi is, what the patches mean, how to start. */
export function HomeAboutSection() {
  return (
    <section
      aria-labelledby="home-about-title"
      className="border-t border-border/60 py-12 sm:py-16 lg:py-20"
    >
      <div className="container-page space-y-12 lg:space-y-14">
        <div
          data-reveal
          className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between"
        >
          <div className="max-w-2xl">
            <p className="text-[13px] font-semibold text-link">Why VerifyMzansi</p>
            <h2
              id="home-about-title"
              className="mt-3 font-display text-[1.75rem] font-semibold leading-tight text-foreground sm:text-[2.25rem]"
            >
              Know who you&rsquo;re dealing with.
            </h2>
            {/* Desktop leaves this out: the welcome at the top already says it (group 982). */}
            <p className="mt-3 text-[15px] leading-7 text-muted-foreground sm:text-base lg:hidden">
              VerifyMzansi connects you with local businesses, items for sale, services, stays, and
              events from people whose IDs we&apos;ve reviewed. Discover, connect and do business
              with confidence.
            </p>
          </div>
          {/* Distinct from the footer's gold "Post for free" button so two identical CTAs never stack. */}
          <Button
            asChild
            size="lg"
            variant="outline"
            className="home-link-arrow h-12 w-full shrink-0 rounded-full px-7 text-base font-semibold sm:w-auto"
          >
            <Link href="/about" prefetch={false}>
              About VerifyMzansi
              <ArrowRight className="h-5 w-5" aria-hidden="true" />
            </Link>
          </Button>
        </div>

        {/* Desktop leaves the patches out: the welcome at the top shows them. */}
        <ul aria-label="Verification badges" className="grid gap-4 sm:grid-cols-3 lg:hidden">
          {BUSINESS_STICKER_SUMMARIES.map(({ key, name, summary }) => (
            <li
              key={key}
              data-reveal
              className="home-feature relative rounded-2xl border border-border bg-card p-5"
            >
              <TrustPatchArt kind={key} size="lg" />
              <h3 className="mt-4 font-body text-base font-semibold text-foreground">{name}</h3>
              <p className="mt-1 text-[15px] leading-6 text-muted-foreground">{summary}</p>
            </li>
          ))}
        </ul>

        <div data-reveal>
          <h3 className="font-display text-xl font-semibold text-foreground">Post in 3 steps</h3>
          <ol className="mt-5 grid gap-5 sm:grid-cols-3">
            {STEPS.map((step, i) => (
              <li key={step} className="flex gap-3">
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-link"
                >
                  {i + 1}
                </span>
                <p className="text-[15px] leading-6 text-foreground">{step}</p>
              </li>
            ))}
          </ol>
        </div>

        <GetAppCard />

        <nav
          aria-label="Learn more"
          className="flex flex-wrap gap-x-6 gap-y-3 border-t border-border pt-6 text-sm font-semibold text-foreground"
        >
          {LINKS.map(({ href, label }) => (
            <Link key={href} href={href} prefetch={false} className={linkClass}>
              {label}
            </Link>
          ))}
        </nav>
      </div>
    </section>
  );
}
