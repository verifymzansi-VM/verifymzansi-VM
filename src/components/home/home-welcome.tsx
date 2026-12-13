import Link from "next/link";
import { ArrowDown, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { brandOutlineButtonClassName } from "@/components/brand";
import { SaFlagStripe } from "@/components/brand/sa-flag-stripe";
import { TrustPatchArt, type TrustPatchKind } from "@/components/trust/trust-patch";
import { TRUST_PATCH_COPY } from "@/components/trust/trust-patch-copy";
import { cn } from "@/lib/utils";
import { ShieldOverText } from "./shield-over-text";

const PATCHES: TrustPatchKind[] = ["id", "cipc", "seen"];

function Dot() {
  return (
    <span aria-hidden="true" className="text-white/35">
      ·
    </span>
  );
}

/**
 * Desktop-only welcome for the home showroom (owner approved 6 Dec 2026). The
 * showroom sits on the deep-green brand surface; the cards keep their size and
 * move right, and the left says who VerifyMzansi is. Phones keep the plain
 * showroom. Rendered inside the showroom section as two layers: the surface
 * under the cards and the welcome text above it.
 */
export function HomeWelcome() {
  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[5] hidden overflow-hidden lg:block"
      >
        <div className="absolute inset-0 bg-brand-green-950" />
        <div className="brand-aurora absolute -inset-[12%] bg-[radial-gradient(ellipse_at_top_left,rgba(20,154,107,0.30),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(8,98,74,0.5),transparent_60%)]" />
        <div className="mzansi-pattern absolute inset-0 opacity-[0.09] invert" />
        {/* CSS background avoids upscaling the 352px shield <img> to 544px
            (which failed Lighthouse image-size-responsive on desktop). */}
        <div className="absolute -bottom-24 left-[22%] h-[34rem] w-[34rem] -translate-x-1/2 bg-[url('/images/brand-shield-large.webp?v=20261007')] bg-contain bg-center bg-no-repeat opacity-[0.06]" />
        {/* A warm light behind the front card and a soft floor under the
            stack, so the posts stand on a stage. */}
        <div className="absolute left-[71%] top-[46%] h-[60rem] w-[60rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(249,190,70,0.40)_0%,rgba(249,190,70,0.14)_30%,rgba(20,154,107,0.18)_48%,transparent_70%)]" />
        <div className="absolute bottom-[2%] left-[71%] h-24 w-[44rem] -translate-x-1/2 rounded-[50%] bg-black/45 blur-3xl" />
        <SaFlagStripe className="absolute inset-x-0 bottom-0" />
      </div>

      <div className="pointer-events-none absolute inset-y-0 left-0 z-[11] hidden w-[42%] [align-items:safe_center] lg:flex">
        {/* On short laptop windows spacing tightens while keeping the logo and
            all three client verification badges clearly visible above the flag stripe. */}
        <div className="pointer-events-auto w-full py-6 pl-12 pr-6 xl:pl-20 xl:pr-10 2xl:pl-28 [@media(max-height:760px)]:py-3">
          <ShieldOverText />
          <p className="mt-5 text-[13px] font-semibold uppercase tracking-[0.22em] text-brand-gold-300 xl:mt-7 [@media(max-height:820px)]:mt-3 [@media(max-height:820px)]:text-xs">
            <span lang="zu">Sawubona</span> <Dot /> <span lang="xh">Molo</span> <Dot />{" "}
            <span lang="tn">Dumela</span> <Dot /> <span lang="af">Welkom</span>
          </p>
          {/* The approved positioning statement, as headline and one sentence. */}
          <p className="mt-3.5 font-display text-[2.25rem] font-bold leading-[1.06] tracking-[-0.03em] text-white xl:text-[3.1rem] [@media(max-height:820px)]:mt-2 [@media(max-height:820px)]:text-[1.95rem]">
            Discover, connect and do business{" "}
            <span className="gold-shine text-brand-gold-300">with confidence.</span>
          </p>
          <p className="mt-4 max-w-[34rem] text-[1.0625rem] leading-7 text-white/75 xl:text-lg xl:leading-8 [@media(max-height:820px)]:mt-2.5 [@media(max-height:820px)]:text-[15px] [@media(max-height:820px)]:leading-6">
            VerifyMzansi is a trusted South African platform connecting people with businesses,
            products, services, tourism and events from ID-reviewed posters.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3 xl:mt-7 [@media(max-height:820px)]:mt-3.5">
            {/* Gold outline, not filled: the footer band's gold "Post for free" is
                Home's one main button (group 66). */}
            <Button
              asChild
              size="lg"
              variant="outline"
              className="h-12 rounded-full border-brand-gold-300/80 bg-brand-gold-300/10 px-7 font-bold text-brand-gold-200 hover:border-brand-gold-200 hover:bg-brand-gold-300/20 hover:text-brand-gold-200 focus-visible:ring-white [@media(max-height:820px)]:h-11"
            >
              <a href="#latest-posts">
                Start exploring
                <ArrowDown aria-hidden="true" className="ml-1 h-4 w-4" />
              </a>
            </Button>
            <Button
              asChild
              size="lg"
              variant="outline"
              className={cn(
                "h-12 rounded-full px-6 [@media(max-height:820px)]:h-11",
                brandOutlineButtonClassName
              )}
            >
              <Link href="/help/business-verification" prefetch={false}>
                <ShieldCheck aria-hidden="true" className="mr-1 h-4 w-4" />
                What we check
              </Link>
            </Button>
          </div>
          {/* The patch line is not part of the text the shield centres on. */}
          <ul
            aria-label="Badges on posts"
            data-shield-ignore
            className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2.5 border-t border-white/10 pt-5 xl:mt-8 [@media(max-height:820px)]:mt-4 [@media(max-height:820px)]:pt-3 [@media(max-height:680px)]:mt-3 [@media(max-height:680px)]:pt-2.5"
          >
            {PATCHES.map((kind) => (
              <li key={kind} className="flex items-center gap-2.5">
                <TrustPatchArt
                  kind={kind}
                  size="lg"
                  className="h-12 w-12 drop-shadow-[0_6px_14px_rgba(0,0,0,0.45)] xl:h-14 xl:w-14 [@media(max-height:820px)]:h-11 [@media(max-height:820px)]:w-11"
                />
                <span className="whitespace-nowrap text-[13px] font-semibold text-white/90">
                  {TRUST_PATCH_COPY[kind].name}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}
