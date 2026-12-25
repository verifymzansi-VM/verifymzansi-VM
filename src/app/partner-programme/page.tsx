import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { InfoHero } from "@/components/safety/info-hero";
import {
  PARTNER_AGREEMENT_POINTS,
  PARTNER_AGREEMENT_VERSION,
  PARTNER_COMMISSION_MONTHS,
  PARTNER_LINK_DAYS,
  PARTNER_RATE_BPS,
} from "@/lib/partners/partner-agreement";
import { readVatStatusWording } from "@/lib/foundation/vat-registration";

export const metadata: Metadata = {
  title: "Partner guide",
  description:
    "How the VerifyMzansi partner programme works: who can join, how you earn, how a business is linked to you and how you get paid.",
  alternates: { canonical: "/partner-programme" },
};

const RATE = `${PARTNER_RATE_BPS / 100}%`;

/** The partner guide (frontend ledger group 979): the booklet as a web page
 * that prints well, with the partner agreement as the binding text. */
export default async function PartnerProgrammePage() {
  const vatStatus = await readVatStatusWording();
  return (
    <div className="flex min-h-screen flex-col">
      <div className="print:hidden">
        <Header />
      </div>
      <main id="main-content" className="flex-1 scroll-mt-24">
        <InfoHero
          title="Partner guide"
          accent="for VerifyMzansi partners."
          description="Introduce local businesses to VerifyMzansi and earn a share of what they pay. You never sell anything and never handle money."
          breadcrumbs={[{ label: "Partner guide" }]}
        />

        <div className="container-page py-10 sm:py-12 print:py-4">
          <div className="max-w-3xl space-y-10">
            <Section id="what" title="1. What the programme is">
              <p>
                You tell businesses you know about VerifyMzansi and share your link or code. When a
                business you referred pays us for its own slots or packages, you earn a commission.
                You never sell anything and never handle money: the business signs up and pays us
                directly.
              </p>
            </Section>

            <Section id="join" title="2. Who can join">
              <p>To join, you:</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>pass our ID review,</li>
                <li>are invited by our staff, and</li>
                <li>accept the partner agreement on your partner page.</li>
              </ul>
              <p>
                We start with a small group of invited partners. To ask,{" "}
                <Link className="underline" href="/contact?topic=general_support">
                  contact us
                </Link>
                .
              </p>
            </Section>

            <Section id="earn" title="3. How you earn">
              <table className="w-full border-collapse text-left">
                <tbody>
                  <Row name="You earn">{PARTNER_AGREEMENT_POINTS[0]}</Row>
                  <Row name="No commission">{PARTNER_AGREEMENT_POINTS[1]}</Row>
                </tbody>
              </table>
              <p>Examples at today&rsquo;s prices:</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>A business buys one R69 slot for 30 days: you earn R13.80.</li>
                <li>A business buys a package of 5 slots for 30 days (R500): you earn R100.</li>
                <li>
                  A business buys one R69 slot every month for a year (R828): you earn R165.60.
                </li>
              </ul>
              {vatStatus ? <p>VAT status: {vatStatus}.</p> : null}
            </Section>

            <Section id="linked" title="4. How a business is linked to you">
              <p>
                You have a link, a code and a QR code on your partner page. A link counts if the
                business opened it before signing up. If they forgot, they type your code in the box
                on their dashboard, which shows for {PARTNER_LINK_DAYS} days after they sign up and
                until their first payment.
              </p>
              <p>
                One partner per business, for good. A partner link counts over an ordinary earlier
                visit. It does not count for your own account, anyone using your ID, or while your
                partnership is not switched on.
              </p>
            </Section>

            <Section id="paid" title="5. How you get paid">
              <p>{PARTNER_AGREEMENT_POINTS[2]}</p>
              <p>
                We check your bank account with a bank confirmation letter you email us. We never
                store your bank details on the website.
              </p>
            </Section>

            <Section id="page" title="6. Your partner page">
              <p>
                Your partner page shows your link, code and QR code, how many businesses signed up
                and how many pay, your commission by stage (pending, approved, paid), anything taken
                off your next payout, and your latest payouts. You earn {RATE} for{" "}
                {PARTNER_COMMISSION_MONTHS} months from each business&rsquo;s first payment.
              </p>
              <p>
                You never see your customers&rsquo; names, contact details, ID or payment details.
              </p>
            </Section>

            <Section id="rules" title="7. Partner rules">
              <ul className="list-disc space-y-1 pl-5">
                {PARTNER_AGREEMENT_POINTS.slice(3, 6).map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </Section>

            <Section id="changes" title="8. Changes and questions">
              <p>{PARTNER_AGREEMENT_POINTS[7]}</p>
              <p>
                Questions about the programme or a commission?{" "}
                <Link className="underline" href="/contact?topic=general_support">
                  Contact us
                </Link>
                .
              </p>
            </Section>

            <section
              id="agreement"
              aria-labelledby="agreement-title"
              className="space-y-3 rounded-2xl border p-5 print:break-before-page print:border-0 print:p-0"
            >
              <h2 id="agreement-title" className="section-title">
                The partner agreement
              </h2>
              <p className="text-sm text-muted-foreground">Version {PARTNER_AGREEMENT_VERSION}</p>
              <ol className="list-decimal space-y-2 pl-5">
                {PARTNER_AGREEMENT_POINTS.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ol>
            </section>

            <p className="text-sm text-muted-foreground">
              This guide explains the programme in plain words. The partner agreement above is the
              binding text.
            </p>
          </div>
        </div>
      </main>
      <div className="print:hidden">
        <Footer />
      </div>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-3 print:break-inside-avoid">
      <h2 id={`${id}-title`} className="section-title">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <tr className="border-b align-top">
      <th scope="row" className="w-40 py-2 pr-4 font-semibold">
        {name}
      </th>
      <td className="py-2">{children}</td>
    </tr>
  );
}
