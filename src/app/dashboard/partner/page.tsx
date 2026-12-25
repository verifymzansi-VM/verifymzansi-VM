import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readFoundationPartnerDashboard } from "@/lib/foundation/partners";
import type { PartnerDashboard } from "@/lib/partners/partner-overview";
import { PartnerOverview } from "./partner-overview";

export const metadata = { title: "Partner programme", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function PartnerDashboardPage() {
  const partner = await readNativeDashboard();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://verifymzansi.com";
  if (partner) return <PartnerOverview partner={partner} appUrl={appUrl} now={new Date()} />;
  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="Partner programme"
        description="Earn commission when businesses you introduce pay for VerifyMzansi plans."
        breadcrumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "Partner programme" }]}
      />
      <section className="rounded-xl border bg-card p-5 text-sm">
        <p>
          You are not a VerifyMzansi partner yet. Partners refer businesses and earn a share of what
          those businesses pay us.
        </p>
        <div className="mt-2 flex flex-wrap gap-4">
          <Link className="underline" href="/partner-programme">
            Partner guide
          </Link>
          <Link className="underline" href="/contact?topic=general_support">
            Ask about becoming a partner
          </Link>
        </div>
      </section>
    </div>
  );
}

async function readNativeDashboard(): Promise<PartnerDashboard | null> {
  const { api } = await readFoundationServerSession();
  const partner = await readFoundationPartnerDashboard(api);
  if (!partner) return null;
  return {
    code: partner.code,
    status: partner.status,
    rateBps: partner.rate_bps,
    referrals: partner.referrals,
    payingReferrals: partner.paying_referrals,
    totals: Object.fromEntries(
      Object.entries(partner.totals).map(([status, value]) => [status.toUpperCase(), Number(value)])
    ),
    recent: partner.recent.map((row) => ({
      id: row.id,
      amountCents: Number(row.amount_cents),
      baseCents: Number(row.base_cents),
      status: row.status.toUpperCase(),
      createdAt: row.created_at,
      eligibleAt: row.eligible_at,
      manual: false,
    })),
    agreementAcceptedAt: partner.agreement_accepted_at,
    dueCents: Number(partner.due_cents),
    clawbackCents: Number(partner.clawback_cents),
    payouts: partner.payouts.map((payout) => ({
      id: payout.id,
      createdAt: payout.created_at,
      reference: payout.reference,
      amountCents: Number(payout.amount_cents),
    })),
  };
}
