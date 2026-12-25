import type { Metadata } from "next";
import Link from "next/link";

import { CipcDocumentGuide } from "@/components/business-verification/cipc-document-guide";
import { Footer } from "@/components/layout/footer";
import { Header } from "@/components/layout/header";
import { InfoHero, SectionHeading } from "@/components/safety/info-hero";
import { TrustPatchArt, type TrustPatchKind } from "@/components/trust/trust-patch";
import { brandGoldButtonClassName } from "@/components/brand";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Business verification",
  alternates: { canonical: "/help/business-verification" },
  description:
    "What the ID reviewed, CIPC registered and Viewed by VerifyMzansi badges mean, and how to get them.",
};

const PATCHES: { kind: TrustPatchKind; name: string; means: string; not: string }[] = [
  {
    kind: "id",
    name: "ID reviewed",
    means: "We reviewed the phone, ID and selfie of the person who runs the profile.",
    not: "It doesn't check the business itself.",
  },
  {
    kind: "cipc",
    name: "CIPC registered",
    means:
      "The company is registered with CIPC and In Business, and the person who runs the profile is a director or a confirmed company representative. We check CIPC's own records, not just the document you send.",
    not: "It is not a tax, B-BBEE or credit check.",
  },
  {
    kind: "seen",
    name: "Viewed by VerifyMzansi",
    means:
      "We viewed this business or this specific Market item. Anyone with a reviewed account can book without CIPC registration.",
    not: "It is not a quality rating or a guarantee.",
  },
];

const DOCUMENTS = [
  {
    name: "Free disclosure",
    how: "Sign in to CIPC BizPortal and use BizProfile to find your company. It has limited information and is for initial review.",
  },
  {
    name: "Disclosure Certificate",
    how: "CIPC eServices → disclosure for official use (R30). Shows current directors and history.",
  },
  {
    name: "Registration Certificate (CoR14.3)",
    how: "Sent to you when the company was registered. Also downloadable from BizPortal.",
  },
];

const NEEDS_INFO = [
  {
    title: "We couldn't find you as a director",
    fix: "If you are a director, check that your verified ID is the one on CIPC's records. If you are a manager or other staff member, choose the company representative option.",
  },
  {
    title: "The document looked edited",
    fix: "Download a fresh PDF from CIPC and send it as-is. Don't open and save it in another app, print it to PDF, or type on it.",
  },
  {
    title: "The status isn't In Business",
    fix: "Bring your annual returns up to date with CIPC, then send a new disclosure.",
  },
  {
    title: "We couldn't read the file",
    fix: "Send the PDF you downloaded from CIPC rather than a photo or scan.",
  },
];

export default function BusinessVerificationHelpPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main id="main-content" className="flex-1">
        <InfoHero
          title="Business verification"
          description="Three badges that show buyers what we've reviewed."
          breadcrumbs={[
            { label: "Help", href: "/help/verification" },
            { label: "Business verification" },
          ]}
          actions={
            <Button asChild variant="trust-gold" size="lg" className={brandGoldButtonClassName}>
              <Link href="/verification">Verify my business</Link>
            </Button>
          }
        />

        <div className="container-page py-10 sm:py-14">
          <div className="max-w-4xl space-y-14">
            <section aria-labelledby="patches-title">
              <SectionHeading
                id="patches-title"
                title="What the badges mean"
                lede="Each one is reviewed before it shows."
              />
              <ul className="mt-6 grid gap-3 sm:grid-cols-3">
                {PATCHES.map((s) => (
                  <li key={s.name} className="surface-card space-y-2 p-5">
                    <TrustPatchArt kind={s.kind} size="lg" />
                    <h3 className="font-body text-base font-semibold">{s.name}</h3>
                    <p className="text-sm leading-6 text-muted-foreground">{s.means}</p>
                    <p className="text-[13px] text-muted-foreground">{s.not}</p>
                  </li>
                ))}
              </ul>
            </section>

            <section aria-labelledby="documents-title" id="documents">
              <SectionHeading
                id="documents-title"
                title="CIPC documents we accept"
                lede="Send one original CIPC PDF and a fresh copy of your ID."
              />
              <ul className="mt-6 grid gap-3 sm:grid-cols-3">
                {DOCUMENTS.map((d) => (
                  <li key={d.name} className="surface-card p-5">
                    <h3 className="font-body text-base font-semibold">{d.name}</h3>
                    <p className="mt-1 text-sm leading-6 text-muted-foreground">{d.how}</p>
                  </li>
                ))}
              </ul>
              <div className="mt-6">
                <CipcDocumentGuide />
              </div>
            </section>

            <section aria-labelledby="representative-title">
              <SectionHeading
                id="representative-title"
                title="Not a director?"
                lede="Managers and other staff can verify a company too."
              />
              <ol className="mt-6 list-decimal space-y-2 pl-5 text-sm leading-6">
                <li>Verify your own ID.</li>
                <li>
                  Choose the representative option. Send your ID and the ID of a director or member
                  on the CIPC document, with their permission.
                </li>
                <li>We send a code to your work email on the company&apos;s own website domain.</li>
                <li>
                  We phone the company on a number we find ourselves — never one you give us — to
                  confirm you work there and may represent it online.
                </li>
              </ol>
            </section>

            <section aria-labelledby="seen-title">
              <SectionHeading
                id="seen-title"
                title="Book a viewing"
                lede="Choose one date and a one-hour slot for video or a visit to your saved address. If visits are unavailable, request an alert. We’ll confirm your hour or suggest another for you to accept."
              />
              <p className="mt-4 text-sm leading-6 text-muted-foreground">
                Your booking confirmation shows the WhatsApp number we’ll call from. We call your
                verified number and compare your face with your account selfie before you show the
                business or item. You don’t need to show ID on video. If the faces don’t match, we
                stop. Another reviewer checks the report before approval. We don’t record calls.
              </p>
              <p className="mt-4 text-sm leading-6 text-muted-foreground">
                A business badge can return when you repost the same business with matching details
                on the same account, until its original expiry. A Market badge is for one post only.
                Changing the item or its photos needs a new check.
              </p>
              <p className="mt-4 text-sm leading-6 text-muted-foreground">
                For an in-person visit, have your ID ready. Photos and screenshots are taken only
                with your consent, stay private, and are deleted within 30 days of upload unless a
                hold applies. Your profile shows only the city we visited.
              </p>
            </section>

            <section aria-labelledby="needs-info-title">
              <SectionHeading
                id="needs-info-title"
                title="If we ask for more"
                lede="You'll get a message on your Verify page. Reply there or send a new document."
              />
              <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                {NEEDS_INFO.map((n) => (
                  <li key={n.title} className="surface-card p-5">
                    <h3 className="font-body text-base font-semibold">{n.title}</h3>
                    <p className="mt-1 text-sm leading-6 text-muted-foreground">{n.fix}</p>
                  </li>
                ))}
              </ul>
            </section>

            <section aria-labelledby="privacy-title">
              <SectionHeading
                id="privacy-title"
                title="Your privacy"
                lede="We keep only what we need."
              />
              <ul className="mt-4 space-y-2 text-sm leading-6 text-muted-foreground">
                <li>
                  Documents are encrypted and seen only by our verification team; every view is
                  logged.
                </li>
                <li>
                  Business check files are encrypted and expire within 30 days of upload, including
                  undecided requests. Legal and fraud holds can delay deletion. Your verified
                  company stays on your account if you delete the profile. Choose its registration
                  number to request a link on another profile.
                </li>
                <li>
                  Your profile shows the suburb, city and province of your registered office. The
                  street address appears only if you choose to show it.
                </li>
                <li>
                  The CIPC and Viewed badges last 12 months. Send fresh documents to renew CIPC.
                  Renewing Viewed needs a new visit or video call.
                </li>
              </ul>
            </section>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
