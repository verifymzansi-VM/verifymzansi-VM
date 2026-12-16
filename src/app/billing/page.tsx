import { TrialPolicy } from "@/components/billing/trial-policy";
import { BillingFaq } from "@/components/billing/billing-faq";
import { getCommercialCatalog } from "@/lib/commercial/plans";
import { PricingOffers } from "@/components/billing/pricing-offers";
import { CurrentSlotsSummary } from "@/components/billing/current-slots-summary";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { PageHeader } from "@/components/layout/page-header";
import { getTrustPublicConfig } from "@/lib/trust-public-config";
import { readVatStatusWording } from "@/lib/foundation/vat-registration";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readFoundationMySlots, type FoundationMySlots } from "@/lib/foundation/billing-runtime";
import { readPostingAllowance, restoredPostingPlanInfo } from "@/lib/foundation/posting-allowance";
import { readDashboardSidebarBadges } from "@/lib/dashboard/sidebar-badges";

export const metadata = {
  title: "Plans and billing",
  description:
    "View your posting slots, manage billing, and choose a once-off plan on VerifyMzansi.",
};

export const dynamic = "force-dynamic";

/**
 * The member's running slots, and whether their free first post is still
 * there to use. Null when they cannot be read: the page then shows the plans
 * and the free-post banner, as before.
 */
async function readMyBilling(): Promise<{
  slots: FoundationMySlots["slots"];
  freePostAvailable: boolean;
} | null> {
  try {
    const { api } = await readFoundationServerSession();
    const [mine, allowance] = await Promise.all([
      readFoundationMySlots(api),
      readPostingAllowance(api, "MZANSI_MARKET"),
    ]);
    return {
      slots: mine.slots,
      freePostAvailable: restoredPostingPlanInfo(allowance).freePostAvailable,
    };
  } catch {
    return null;
  }
}

export default async function BillingPage() {
  // The trial policy shows its fixed defaults (DEFAULT_COMMERCIAL_SETTINGS.trials).
  const [catalog, vatStatus, mine, badges] = await Promise.all([
    getCommercialCatalog(),
    readVatStatusWording(),
    readMyBilling(),
    readDashboardSidebarBadges(),
  ]);
  const trustConfig = getTrustPublicConfig();

  // Inside the dashboard's own frame (sidebar and phone menu), as every other
  // page the dashboard sidebar opens.
  return (
    <DashboardShell initialBadges={badges}>
      <div className="space-y-8">
        <PageHeader
          title="Plans and billing"
          description="Individual slots, Multi-listing packages, and Business Sponsors — paid once via Ozow, never auto-renewing."
          breadcrumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "Plans and billing" }]}
        />

        {mine ? <CurrentSlotsSummary slots={mine.slots} /> : null}

        {/* The free first post only while the member can still use it. */}
        {mine === null || mine.freePostAvailable ? <TrialPolicy variant="banner" /> : null}

        <PricingOffers offers={catalog.retail} onSale={catalog.onSale} renewalNote />

        <BillingFaq
          merchantName={trustConfig.ozowMerchantName}
          vatStatus={vatStatus ?? undefined}
        />
      </div>
    </DashboardShell>
  );
}
