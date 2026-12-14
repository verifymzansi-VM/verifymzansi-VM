import Link from "next/link";
import type React from "react";
import {
  ArrowRight,
  Building2,
  CreditCard,
  FileLock2,
  LifeBuoy,
  Mail,
  MapPin,
  Scale,
} from "lucide-react";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { BrandShield } from "@/components/shared/brand-shield";
import { brandGoldButtonClassName, brandOutlineButtonClassName } from "@/components/brand";
import { InfoHero, SectionHeading } from "@/components/safety/info-hero";
import { TrustPatch, TrustPatchArt, type TrustPatchKind } from "@/components/trust/trust-patch";
import { TRUST_PATCH_COPY } from "@/components/trust/trust-patch-copy";
import { Button } from "@/components/ui/button";
import { SAFETY_RULES as safetyRules } from "@/lib/constants/safety-rules";
import {
  getConfiguredContactRows,
  getConfiguredLegalIdentityRows,
  getTrustPublicConfig,
} from "@/lib/trust-public-config";
import { readVatStatusWording } from "@/lib/foundation/vat-registration";

export const metadata = {
  title: "Trust & Safety",
  alternates: { canonical: "/trust-safety" },
  description:
    "What the ID reviewed, CIPC registered and Viewed by VerifyMzansi badges mean, how we check them, and how VerifyMzansi protects identity data and payments.",
};

/** The three verification badges: who each is for and how we check it. */
const BADGES: ReadonlyArray<{
  kind: TrustPatchKind;
  forWho: string;
  steps: readonly string[];
}> = [
  {
    kind: "id",
    forWho: "Everyone who posts",
    steps: [
      "A one-time code to an SA mobile number.",
      "A live photo of a South African Smart ID card or green ID book, and a selfie.",
      "Checked by our team or Didit, our independent verification partner, then encrypted.",
    ],
  },
  {
    kind: "cipc",
    forWho: "Registered companies",
    steps: [
      "The owner sends a CIPC document for the company.",
      "We check CIPC's own records that the company is In Business.",
      "We confirm the person is a director or a company representative.",
    ],
  },
  {
    kind: "seen",
    forWho: "Businesses and Market items",
    steps: [
      "Book a WhatsApp video call. No CIPC registration needed.",
      "We compare your face with your account selfie. No ID is needed on video.",
      "Show the business or item live. We also visit businesses in some areas.",
    ],
  },
];

const reportSteps = [
  { title: "Stop the deal", description: "No more money, codes or documents." },
  { title: "Keep evidence", description: "Save chats, links and payment references." },
  { title: "Report it", description: "Tell us, and SAPS for crimes." },
] as const;

const textLink = "font-semibold text-link underline underline-offset-4";

function InfoCard({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <section className="surface-card flex flex-col p-5">
      <span className="icon-tile area-market-tile">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <h3 className="mt-4 font-body text-base font-semibold text-foreground">{title}</h3>
      <div className="mt-1.5 flex-1 space-y-2 text-sm leading-6 text-muted-foreground">
        {children}
      </div>
    </section>
  );
}

function ExampleProfileCard() {
  return (
    <div className="hero-panel p-6">
      <p className="text-xs font-medium text-muted-foreground">How a checked business looks</p>
      <div className="mt-4 flex items-center gap-3">
        <span
          aria-hidden="true"
          className="flex h-12 w-12 items-center justify-center rounded-xl bg-muted font-display text-lg font-bold text-foreground"
        >
          B
        </span>
        <div className="min-w-0">
          <p className="font-semibold text-foreground">Your business</p>
          <p className="text-sm text-muted-foreground">Your town</p>
        </div>
      </div>
      <ul aria-label="Example badges" className="mt-5 space-y-2.5 border-t border-border/60 pt-4">
        {BADGES.map(({ kind }) => (
          <li key={kind}>
            <TrustPatch kind={kind} size="md" showName interactive={false} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export default async function TrustSafetyPage() {
  const trustConfig = getTrustPublicConfig();
  const vatStatus = await readVatStatusWording();
  const legalIdentityRows = getConfiguredLegalIdentityRows(trustConfig);
  const contactRows = getConfiguredContactRows(trustConfig);

  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <main id="main-content" className="flex-1">
        <InfoHero
          title="Trust & Safety"
          description="Verification helps reduce risk, but it does not replace your own checks."
          breadcrumbs={[{ label: "Trust & Safety" }]}
          actions={
            <>
              <Button asChild variant="trust-gold" size="lg" className={brandGoldButtonClassName}>
                <Link href="/contact?topic=fraud_report">Report a concern</Link>
              </Button>
              <Button asChild variant="outline" size="lg" className={brandOutlineButtonClassName}>
                <Link href="/safety">Safety tips</Link>
              </Button>
            </>
          }
          aside={<ExampleProfileCard />}
        />

        <div className="container-page space-y-14 py-10 sm:space-y-20 sm:py-14">
          {/* ── The three verification badges ───────────────────── */}
          <section id="badges" aria-labelledby="badges-title" className="scroll-mt-24">
            <SectionHeading
              id="badges-title"
              title="Three verification badges"
              lede="Verification badges (called stickers in our Posting Terms) show what we checked. They are signals, not promises."
            />

            <ul className="mt-8 grid gap-4 md:grid-cols-3 lg:gap-6">
              {BADGES.map(({ kind, forWho, steps }) => (
                <li key={kind} className="surface-card flex flex-col p-5 sm:p-6">
                  <TrustPatchArt kind={kind} size="lg" />
                  <h3 className="mt-4 font-body text-lg font-semibold text-foreground">
                    {TRUST_PATCH_COPY[kind].name}
                  </h3>
                  <p className="mt-0.5 text-sm font-medium text-link">{forWho}</p>
                  <p className="mt-3 text-xs font-semibold text-muted-foreground">How we check</p>
                  <ol className="mt-1.5 flex-1 space-y-1.5">
                    {steps.map((step, index) => (
                      <li key={step} className="flex gap-2.5 text-sm leading-6 text-foreground">
                        <span
                          aria-hidden="true"
                          className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground"
                        >
                          {index + 1}
                        </span>
                        {step}
                      </li>
                    ))}
                  </ol>
                  <Link
                    href="/verification"
                    className="mt-4 inline-flex min-h-10 items-center gap-1.5 self-start text-sm font-semibold text-link underline-offset-4 hover:underline"
                  >
                    How to get it
                    <span className="sr-only">: {TRUST_PATCH_COPY[kind].name}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>

            <div className="mt-6 space-y-2 text-sm leading-6 text-muted-foreground">
              <p>
                ID reviewed is done once. CIPC registered and Viewed by VerifyMzansi last 12 months.
              </p>
              <p className="flex items-start gap-2">
                <MapPin className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
                Posters choose their area. We only confirm a location during an in-person visit.
              </p>
              <p>
                <Link href="/help/business-verification" className={textLink}>
                  More about the business badges
                </Link>
              </p>
            </div>
          </section>

          {/* ── What you see on a post ───────────────────────────── */}
          <section
            aria-labelledby="on-a-post-title"
            className="grid gap-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-14"
          >
            <SectionHeading
              id="on-a-post-title"
              title="What you see on a post"
              lede="A post shows only the badges its poster holds. Tap one to see what it means."
            />

            <div>
              <ul className="divide-y divide-border/70 overflow-hidden rounded-3xl border border-border/70 bg-card elev-xs">
                {BADGES.map(({ kind }) => (
                  <li
                    key={kind}
                    className="grid gap-2 px-5 py-4 sm:grid-cols-[13rem_minmax(0,1fr)] sm:items-center sm:gap-5"
                  >
                    <TrustPatch kind={kind} size="sm" showName interactive={false} />
                    <p className="text-sm leading-6 text-muted-foreground">
                      {TRUST_PATCH_COPY[kind].meaning}
                    </p>
                  </li>
                ))}
              </ul>
              <p className="mt-4 text-sm leading-6 text-foreground">
                No badge means not checked yet, not a bad sign.
              </p>
            </div>
          </section>

          {/* ── Safe dealing ─────────────────────────────────────── */}
          <section aria-labelledby="deal-title">
            <SectionHeading id="deal-title" title="Before you continue a deal" />
            <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
              <ul className="surface-card divide-y divide-border/60">
                {safetyRules.map((rule) => (
                  <li key={rule} className="flex items-center gap-3 px-4 py-3.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-meaning-star/15 text-meaning-star">
                      <BrandShield className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <p className="text-sm leading-6 text-foreground">{rule}</p>
                  </li>
                ))}
              </ul>

              <div className="rounded-3xl bg-warm-900 p-6 text-white dark:bg-card dark:text-foreground dark:ring-1 dark:ring-border">
                <h3 className="font-display text-xl font-bold">If something feels wrong</h3>
                <ol className="mt-5 space-y-4">
                  {reportSteps.map((step, index) => (
                    <li key={step.title} className="flex gap-3.5">
                      <span
                        aria-hidden="true"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-gold text-sm font-bold text-brand-gold-950"
                      >
                        {index + 1}
                      </span>
                      <div>
                        <h4 className="text-sm font-semibold">{step.title}</h4>
                        <p className="text-sm leading-6 text-white/75 dark:text-muted-foreground">
                          {step.description}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
                <div className="mt-6 flex flex-wrap gap-2.5">
                  <Button asChild variant="trust-gold">
                    <Link href="/contact?topic=fraud_report">Report a concern</Link>
                  </Button>
                  <Button
                    asChild
                    variant="outline"
                    className="border-white/25 bg-transparent text-white hover:bg-white/10 dark:border-input dark:text-foreground dark:hover:bg-muted"
                  >
                    <Link href="/safety/scam-alerts">Common scams</Link>
                  </Button>
                </div>
              </div>
            </div>
          </section>

          {/* ── Data, rights & payments ─────────────────────────── */}
          <section aria-labelledby="data-title">
            <SectionHeading id="data-title" title="Your data, rights and payments" />
            <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <InfoCard title="Identity data" icon={FileLock2}>
                <p>Used only for verification, fraud prevention and the law. Stored encrypted.</p>
                <p className="flex flex-col gap-1">
                  <Link href="/privacy" className={textLink}>
                    Privacy Policy
                  </Link>
                  <Link href="/dsar" className={textLink}>
                    POPIA request form
                  </Link>
                </p>
              </InfoCard>

              <InfoCard title="PAIA and POPIA" icon={Scale}>
                <p>Request, correct or delete your data. Escalate to the Information Regulator.</p>
                <Link href="/paia" className={`block ${textLink}`}>
                  PAIA manual
                </Link>
              </InfoCard>

              <InfoCard title="Payments" icon={CreditCard}>
                <p>
                  Secure checkout in rand on Ozow&apos;s hosted page. Expect VerifyMzansi
                  {trustConfig.ozowMerchantName &&
                  trustConfig.ozowMerchantName.trim().toLowerCase() !== "verifymzansi"
                    ? ` or ${trustConfig.ozowMerchantName}`
                    : ""}{" "}
                  as the merchant.
                </p>
                {vatStatus && <p>VAT status: {vatStatus}</p>}
              </InfoCard>

              <InfoCard title="Support channels" icon={LifeBuoy}>
                <div className="grid gap-1">
                  <a
                    href={`mailto:${trustConfig.supportEmail}`}
                    className="inline-flex min-h-10 items-center gap-2 break-all font-medium text-foreground hover:text-link"
                  >
                    <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {trustConfig.supportEmail}
                  </a>
                  <a
                    href={`mailto:${trustConfig.securityEmail}`}
                    className="inline-flex min-h-10 items-center gap-2 break-all font-medium text-foreground hover:text-link"
                  >
                    <Scale className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {trustConfig.securityEmail}
                  </a>
                </div>
              </InfoCard>
            </div>
          </section>

          {/* ── Company transparency ─────────────────────────────── */}
          <section aria-labelledby="company-title" className="hero-panel p-5 sm:p-8">
            <div className="grid gap-8 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)] lg:gap-12">
              <div>
                <span className="icon-tile area-market-tile">
                  <Building2 className="h-5 w-5" aria-hidden="true" />
                </span>
                <h2 id="company-title" className="mt-4 section-title">
                  Who runs VerifyMzansi
                </h2>
                <p className="section-lede">Check us on CIPC: {trustConfig.cipcNumber}.</p>
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">Business identity</h3>
                  <dl className="mt-3 divide-y divide-border/60 rounded-2xl border border-border/60 bg-background/60">
                    {legalIdentityRows.map((row) => (
                      <div key={row.label} className="px-4 py-3">
                        <dt className="text-xs font-medium text-muted-foreground">{row.label}</dt>
                        <dd className="mt-0.5 break-words text-sm font-medium text-foreground">
                          {row.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-foreground">Contact details</h3>
                  <dl className="mt-3 divide-y divide-border/60 rounded-2xl border border-border/60 bg-background/60">
                    {contactRows.map((row) => (
                      <div key={row.label} className="px-4 py-3">
                        <dt className="text-xs font-medium text-muted-foreground">{row.label}</dt>
                        <dd className="mt-0.5 break-words text-sm font-medium text-foreground">
                          {row.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
}
