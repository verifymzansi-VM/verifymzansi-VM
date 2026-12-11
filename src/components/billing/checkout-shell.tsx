import Link from "next/link";
import { LockKeyhole } from "lucide-react";
import { BrandLogo } from "@/components/shared/brand-logo";
import { PartnerLogo } from "@/components/shared/partner-logo";

/** The checkout pages' frame: the logo and "Secure checkout" bar, and the
 * patterned main area the checkout card sits in. */
export function CheckoutShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-border/60 bg-card/80">
        <div className="container-page flex h-16 items-center justify-between gap-4">
          <Link
            href="/"
            aria-label="VerifyMzansi home"
            className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <BrandLogo size="sm" />
          </Link>
          {/* Ozow's logo where people pay. On phones the words give way to the
              lock and the logo, which fit beside our own logo. */}
          <span className="inline-flex items-center gap-2 text-xs font-semibold text-muted-foreground sm:text-sm">
            <LockKeyhole aria-hidden="true" className="h-4 w-4 text-link" />
            <span className="sr-only sm:not-sr-only">Secure checkout by</span>
            <PartnerLogo partner="ozow" />
          </span>
        </div>
      </header>

      <main
        id="main-content"
        className="bg-hero-mesh flex flex-1 scroll-mt-24 justify-center px-4 py-6 sm:items-center sm:py-8"
      >
        {children}
      </main>
    </div>
  );
}
