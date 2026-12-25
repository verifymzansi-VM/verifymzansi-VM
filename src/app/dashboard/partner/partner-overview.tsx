import Link from "next/link";
import { Download } from "lucide-react";
import { WhatsAppIcon } from "@/components/icons/social-icons";
import { PageHeader } from "@/components/layout/page-header";
import { BrandSurface } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatPlanPrice } from "@/lib/constants/pricing";
import { qrCodePngDataUrl } from "@/lib/qr-code";
import {
  earnedThisMonth,
  nextPayoutCents,
  partnerReferralLink,
  whatsAppShareUrl,
  type PartnerDashboard,
} from "@/lib/partners/partner-overview";
import { PartnerAgreementCard } from "./partner-agreement-card";

const date = new Intl.DateTimeFormat("en-ZA", {
  dateStyle: "medium",
  timeZone: "Africa/Johannesburg",
});
const STATUS_TEXT: Record<string, string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  PAID: "Paid",
  REVERSED: "Reversed",
};

const PARTNER_STATUS_TEXT: Record<string, string> = {
  pending: "Not switched on yet",
  active: "Active",
  suspended: "Suspended",
};

/** The partner page (frontend ledger groups 80 and 979). */
export function PartnerOverview({
  partner,
  appUrl,
  now,
}: {
  partner: PartnerDashboard;
  appUrl: string;
  now: Date;
}) {
  const link = partnerReferralLink(appUrl, partner.code);
  const earned = earnedThisMonth(partner.recent, now);
  const qrHref = qrCodePngDataUrl(link);
  const rate = `${partner.rateBps / 100}%`;

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="Partner programme"
        description="Earn commission when businesses you introduce pay for VerifyMzansi plans."
        breadcrumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "Partner programme" }]}
      />

      {partner.agreementAcceptedAt ? null : <PartnerAgreementCard />}
      {partner.status === "active" ? null : (
        <p className="text-sm text-muted-foreground">
          You earn nothing until you accept the partner agreement and we switch your partnership on.
        </p>
      )}

      <BrandSurface as="section" aria-label="This month" className="rounded-3xl px-5 py-6 sm:px-8">
        <dl className="relative grid grid-cols-2 gap-4">
          <div className="min-w-0">
            <dt className="text-sm text-white/70">Earned this month</dt>
            <dd className="font-display text-2xl font-bold tabular-nums text-white sm:text-4xl">
              {formatPlanPrice(earned.cents)}
            </dd>
            <dd className="mt-1 text-xs text-white/60">
              Includes commission still in its waiting period.
            </dd>
            {earned.complete ? null : (
              <dd className="text-xs text-white/60">From your latest 50 commissions.</dd>
            )}
          </div>
          <div className="min-w-0">
            <dt className="text-sm text-white/70">Next payout</dt>
            <dd className="font-display text-2xl font-bold tabular-nums text-brand-gold-300 sm:text-4xl">
              {formatPlanPrice(nextPayoutCents(partner))}
            </dd>
            <dd className="mt-1 text-xs text-white/60">Paid monthly from R100.</dd>
          </div>
        </dl>
      </BrandSurface>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle as="h2" className="text-lg">
                Share
              </CardTitle>
              <Badge variant={partner.status === "active" ? "default" : "secondary"}>
                {PARTNER_STATUS_TEXT[partner.status] ?? "Not active"}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="break-all rounded-md bg-muted p-3 font-mono text-sm">{link}</p>
            <p className="text-sm text-muted-foreground">
              Code <strong className="text-foreground">{partner.code}</strong>
            </p>
            <div className="grid gap-2 sm:flex sm:flex-wrap">
              <Button asChild className="gap-1.5">
                <a href={whatsAppShareUrl(link)} target="_blank" rel="noopener noreferrer">
                  <WhatsAppIcon aria-hidden="true" className="h-4 w-4" />
                  Share on WhatsApp
                </a>
              </Button>
              <Button asChild variant="outline" className="gap-1.5">
                <a href={qrHref} download={`verifymzansi-partner-${partner.code}.png`}>
                  <Download aria-hidden="true" className="h-4 w-4" />
                  Download QR code
                </a>
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle as="h2" className="text-lg">
              Progress
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Figures
              items={[
                ["Signed up", String(partner.referrals)],
                ["Paying", String(partner.payingReferrals)],
              ]}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle as="h2" className="text-lg">
              Money
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Figures
              items={[
                ["Pending", formatPlanPrice(partner.totals.PENDING ?? 0)],
                ["Approved", formatPlanPrice(partner.totals.APPROVED ?? 0)],
                ["Paid", formatPlanPrice(partner.totals.PAID ?? 0)],
                ...(partner.clawbackCents > 0
                  ? ([
                      ["Taken off your next payout", formatPlanPrice(partner.clawbackCents)],
                    ] as Array<[string, string]>)
                  : []),
              ]}
            />
            <p className="text-sm text-muted-foreground">
              You earn {rate} of what each business you refer pays for its own slots and packages,
              excluding VAT, for 12 months from its first payment. Each commission waits 30 days,
              then is approved if the payment stands.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle as="h2" className="text-lg">
              Help
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              <li>
                <Link className="underline" href="/partner-programme">
                  Partner guide
                </Link>
              </li>
              <li>
                <Link className="underline" href="/terms#partners">
                  Partner rules
                </Link>
              </li>
              <li>
                <Link className="underline" href="/contact?topic=general_support">
                  Contact us
                </Link>
              </li>
            </ul>
          </CardContent>
        </Card>
      </div>

      <Payouts payouts={partner.payouts} />

      <RecentCommission recent={partner.recent} />

      <p className="text-xs text-muted-foreground">
        No commission on free posts, Business Sponsor or government contracts, your own purchases,
        purchases by any account using your ID, or refunded payments.
      </p>
    </div>
  );
}

/** The latest payouts: date, bank reference and amount. */
function Payouts({ payouts }: { payouts: PartnerDashboard["payouts"] }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">Payouts</h2>
      {payouts.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payouts yet.</p>
      ) : (
        <ul className="space-y-2">
          {payouts.map((payout) => (
            <li
              key={payout.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 text-sm"
            >
              <span className="font-semibold">{formatPlanPrice(payout.amountCents)}</span>
              <span className="text-muted-foreground">
                {date.format(new Date(payout.createdAt))} · {payout.reference}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Each commission's amount, the payment it was earned on and its stage (today's list). */
function RecentCommission({ recent }: { recent: PartnerDashboard["recent"] }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">Recent commission</h2>
      {recent.length === 0 ? (
        <p className="text-sm text-muted-foreground">No commission yet.</p>
      ) : (
        <ul className="space-y-2">
          {recent.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 text-sm"
            >
              <span className="font-semibold">{formatPlanPrice(row.amountCents)}</span>
              <span className="text-muted-foreground">
                on {formatPlanPrice(row.baseCents)} · {date.format(new Date(row.createdAt))}
              </span>
              <Badge variant={row.status === "REVERSED" ? "secondary" : "outline"}>
                {STATUS_TEXT[row.status] ?? row.status}
              </Badge>
              {row.status === "PENDING" ? (
                <span className="text-xs text-muted-foreground">
                  {row.manual
                    ? "Awaiting manual approval"
                    : `Eligible ${date.format(new Date(row.eligibleAt))}`}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Figures({ items }: { items: Array<[string, string]> }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {items.map(([name, value]) => (
        <div key={name} className="rounded-xl border p-3">
          <dt className="text-xs text-muted-foreground">{name}</dt>
          <dd className="font-display text-xl font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
