import { buildTermsTextSections } from "@/lib/legal/terms-text";
import { readCurrentPublishedPostingTerms } from "@/lib/legal/current-posting-terms";
import Link from "next/link";
import { Mail } from "lucide-react";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { LegalBlocks, LegalDocument, type LegalSection } from "@/components/safety/legal-document";
import { LEGAL_CONTACT_EMAIL } from "@/lib/contact-email";
import {
  getConfiguredLegalNoticeRows,
  getTrustPublicConfig,
  registeredAddressNote,
} from "@/lib/trust-public-config";

export const metadata = {
  title: "Terms of Service",
  alternates: { canonical: "/terms" },
  description:
    "VerifyMzansi terms of service: our role, what our checks mean, payments, refunds and posting rules for marketplace listings, businesses, tourism and events in South Africa.",
};

export default async function TermsPage() {
  const trustConfig = getTrustPublicConfig();
  const legalRows = getConfiguredLegalNoticeRows(trustConfig);
  let published: Awaited<ReturnType<typeof readCurrentPublishedPostingTerms>> = null;
  if (process.env.FOUNDATION_SUPABASE_URL) {
    try {
      published = await readCurrentPublishedPostingTerms();
    } catch {
      /* Fail closed below. */
    }
    if (!published)
      return (
        <div className="flex min-h-screen flex-col">
          <Header />
          <main id="main-content" className="container-page flex-1 py-12">
            <h1 className="text-2xl font-semibold">Terms temporarily unavailable</h1>
            <p className="mt-3">Please try again shortly.</p>
          </main>
          <Footer />
        </div>
      );
  }
  const textSections = published?.sections ?? buildTermsTextSections(trustConfig);
  // ECTA s43(1): the details the registered identity rows do not already give.
  // The registered address is named (as recorded at CIPC), never printed.
  const registeredAddress = registeredAddressNote();
  const aboutRows = [
    ...legalRows,
    {
      label: "Legal status",
      value: "Private company, registered in South Africa with CIPC",
    },
    {
      label: "Address for legal notices",
      value: `${registeredAddress}. Legal notices may also be sent by email to ${LEGAL_CONTACT_EMAIL}; we confirm receipt.`,
    },
    {
      label: "Phone",
      value: trustConfig.supportPhone ?? trustConfig.informationOfficerPhone ?? "",
    },
    { label: "Email", value: trustConfig.supportEmail },
    { label: "Website", value: "verifymzansi.com" },
    {
      label: "Dispute resolution code",
      value: "None yet. You can escalate a complaint to the National Consumer Commission.",
    },
  ].filter((row) => row.value);

  const sections: LegalSection[] = [
    ...textSections.map((section) => ({
      id: section.id,
      navLabel: section.navLabel,
      title: section.title,
      content: <LegalBlocks paragraphs={section.content} />,
    })),
    {
      id: "about-us",
      navLabel: "About us",
      title: "Who we are",
      content: (
        <dl className="grid max-w-prose gap-x-6 gap-y-2 text-[15px] leading-7 sm:grid-cols-[auto_1fr]">
          {aboutRows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="font-semibold text-foreground">{row.label}</dt>
              <dd className="text-foreground">{row.value}</dd>
            </div>
          ))}
        </dl>
      ),
    },
    {
      id: "privacy-contact",
      navLabel: "Privacy & contact",
      title: "Privacy & contact",
      content: (
        <div className="max-w-prose space-y-4">
          <p className="text-[15px] leading-7 text-foreground">
            Your use of VerifyMzansi is also governed by our Privacy Policy, which also explains how
            we keep your information secure.
          </p>
          <p className="text-[15px] leading-7 text-foreground">
            To keep a copy of these Terms, use your browser&apos;s Print or Save as PDF.
          </p>
          <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
            <Link
              href="/privacy"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-input bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              View Privacy Policy
            </Link>
            <a
              href={`mailto:${LEGAL_CONTACT_EMAIL}`}
              className="inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-semibold text-link underline underline-offset-4 hover:text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Mail className="h-4 w-4" aria-hidden="true" />
              {LEGAL_CONTACT_EMAIL}
            </a>
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <main id="main-content" className="flex-1">
        <LegalDocument
          title="Terms of Service"
          meta="Updated December 2026"
          description="Plain-English rules for using VerifyMzansi, governed by South African law."
          breadcrumbs={[{ label: "Terms of Service" }]}
          summary={
            <p>
              In plain terms: browsing VerifyMzansi is free. To post, you complete a South African
              ID check first, keep your posts honest, and deal directly with buyers — we never take
              commission and we never hold buyer money. Paid slots are once-off via Ozow and never
              auto-renew.
            </p>
          }
          sections={sections}
        />
      </main>

      <Footer />
    </div>
  );
}
