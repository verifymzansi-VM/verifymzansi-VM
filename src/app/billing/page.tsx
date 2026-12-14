import { TrialPolicy } from "@/components/billing/trial-policy";
import { BillingFaq } from "@/components/billing/billing-faq";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { getCommercialCatalog } from "@/lib/commercial/plans";
import { PricingOffers } from "@/components/billing/pricing-offers";
import { BrandSurface } from "@/components/brand";
import { PageHeader } from "@/components/layout/page-header";
import { getTrustPublicConfig } from "@/lib/trust-public-config";
import { readVatStatusWording } from "@/lib/foundation/vat-registration";

export const metadata = {
  title: "Billing & Plans",
  description:
    "View your posting slots, manage billing, and choose a once-off plan on VerifyMzansi.",
};

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  // The trial policy shows its fixed defaults (DEFAULT_COMMERCIAL_SETTINGS.trials).
  const [catalog, vatStatus] = await Promise.all([getCommercialCatalog(), readVatStatusWording()]);
  const trustConfig = getTrustPublicConfig();

  return (
    <div className="flex min-h-screen flex-col">
      <Header isAuthenticated />
      <main id="main-content" className="flex-1 scroll-mt-24 bg-background">
        <BrandSurface as="section">
          <div className="container-page pb-9 pt-6 sm:pb-11 sm:pt-8">
            <PageHeader
              title="Choose your plan"
              description="Individual slots, Multi-listing packages, and Business Sponsors — paid once via Ozow, never auto-renewing."
              breadcrumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "Billing" }]}
              tone="inverse"
            />
          </div>
        </BrandSurface>

        <div className="container-page space-y-10 py-8 sm:py-10">
          <TrialPolicy variant="banner" />

          <PricingOffers offers={catalog.retail} onSale={catalog.onSale} renewalNote />

          <BillingFaq
            merchantName={trustConfig.ozowMerchantName}
            vatStatus={vatStatus ?? undefined}
          />
        </div>
      </main>
      <Footer />
    </div>
  );
}
