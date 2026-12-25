import type { Metadata } from "next";
import Link from "next/link";
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  FileText,
  MapPin,
  Monitor,
  Phone,
  Smartphone,
} from "lucide-react";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { InfoHero, SectionHeading } from "@/components/safety/info-hero";
import { TrustPatchArt, type TrustPatchKind } from "@/components/trust/trust-patch";
import { TRUST_PATCH_COPY } from "@/components/trust/trust-patch-copy";
import { brandGoldButtonClassName } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { SUPPORT_CONTACT_EMAIL } from "@/lib/contact-email";

export const metadata: Metadata = {
  title: "Verification help",
  alternates: { canonical: "/help/verification" },
  description: "Common reasons for verification rejection and how to fix them on VerifyMzansi.",
};

/* ------------------------------------------------------------------ */
/*  Rejection explanations (mirrors REJECTION_GUIDANCE in verification */
/*  page but with extended detail and tips)                            */
/* ------------------------------------------------------------------ */

interface RejectionEntry {
  code: string;
  title: string;
  description: string;
  tips: string[];
}

const REJECTIONS: RejectionEntry[] = [
  {
    code: "blurry_image",
    title: "Blurry photo",
    description: "The photo wasn't sharp enough to read the details clearly.",
    tips: [
      "Use natural daylight or a well-lit room and switch off the flash.",
      "Hold your phone steady, or rest your elbows on a table.",
      "Tap the screen to focus before taking the photo.",
    ],
  },
  {
    code: "mismatch",
    title: "Details don't match",
    description: "The name or ID number you entered doesn't match the document you uploaded.",
    tips: [
      "Enter your full legal name exactly as it appears on your ID.",
      "Double-check your 13-digit SA ID number — even one wrong digit will cause a mismatch.",
      "If you recently changed your name, photograph your updated ID.",
    ],
  },
  {
    code: "expired_document",
    title: "Expired document",
    description: "This document has passed its expiry date.",
    tips: [
      "Renew it at your nearest Home Affairs branch.",
      "Or use your valid South African Smart ID card or green barcoded ID book instead.",
    ],
  },
  {
    code: "incomplete_info",
    title: "Cut-off or incomplete document",
    description: "Part of the document was cut off or hidden in the photo.",
    tips: [
      "Fit the entire document in frame from corner to corner.",
      "Place it flat on a plain, contrasting surface.",
      "Keep all four corners visible and make sure your fingers don't cover any text.",
    ],
  },
  {
    code: "wrong_document_type",
    title: "Unsupported document",
    description: "We couldn't recognise this as a valid South African identity document.",
    tips: [
      "We accept a South African Smart ID card or green barcoded ID book only.",
      "Passports, driver's licences, and bank statements can't be used for ID review.",
    ],
  },
  {
    code: "not_sa_document",
    title: "Non-South African document",
    description: "Only South African identity documents are supported right now.",
    tips: [
      "Photograph your South African Smart ID card or green barcoded ID book.",
      "Passports (South African or foreign) and foreign permits aren't supported.",
    ],
  },
  {
    code: "insufficient_face_visibility",
    title: "Face not clear enough in your selfie",
    description: "We couldn't see your face clearly enough to match it to your ID photo.",
    tips: [
      "Look straight into the camera.",
      "Take off sunglasses, hats, or anything covering your face.",
      "Stand in even light with no bright window behind you.",
    ],
  },
  {
    code: "location_mismatch",
    title: "Location couldn't be detected",
    description: "Automatic location can be rough or unavailable on some networks.",
    tips: [
      "Pick your province and city manually.",
      "Check your selection, then tap Save location & finish.",
      "Your area is saved right away. No proof of address is needed, and we don't check it.",
    ],
  },
  {
    code: "high_risk_override",
    title: "Sent for a closer look",
    description:
      "Your submission was flagged for a manual check. This doesn't mean you were rejected — our team will review it.",
    tips: [
      "You don't need to do anything right now.",
      "Our team usually completes manual reviews within 1–2 business days.",
      "We'll notify you as soon as there's an update.",
    ],
  },
];

/* ------------------------------------------------------------------ */
/*  Verification steps overview                                        */
/* ------------------------------------------------------------------ */

const STEPS = [
  {
    icon: Phone,
    name: "Phone number",
    description: "A one-time code to your SA mobile number.",
  },
  {
    icon: FileText,
    name: "Identity document",
    description: "A clear live photo of your South African Smart ID card or green ID book.",
  },
  {
    icon: Camera,
    name: "Selfie",
    description: "A selfie we match to your ID photo.",
  },
];

/** Not a check: the area is needed to post, but we don't verify it. */
const AREA = {
  icon: MapPin,
  name: "Your area",
  description:
    "Pick your province and town; you need it to post. We don't check it: we only confirm a place during a Viewed by VerifyMzansi visit.",
};

const BADGE_KINDS: TrustPatchKind[] = ["id", "cipc", "seen"];

const CAMERA_HELP = [
  {
    icon: Monitor,
    title: "On a computer",
    subtitle: "Chrome, Edge, Firefox, Safari",
    tips: [
      "Open the lock icon next to the address bar and set Camera to Allow for this site.",
      "If Camera was previously set to Block, Chrome may stop showing a new prompt until you reset permission to Ask or Allow in site settings.",
      "Refresh the page and press Open Camera again.",
      "If no prompt appears, close other apps or tabs using your camera and retry.",
    ],
  },
  {
    icon: Smartphone,
    title: "On a phone",
    subtitle: "Android and iPhone",
    tips: [
      "Make sure browser camera permission is enabled in your phone Settings.",
      "On iPhone Safari: Settings > Safari > Camera > Allow.",
      "On Android Chrome: Site settings > Camera > Allow for this site.",
      "If you tapped Block before, Chrome will not re-prompt until you change this site back to Ask or Allow.",
      "If the prompt still does not appear, restart the browser and try again.",
    ],
  },
  {
    icon: Smartphone,
    title: "Inside WhatsApp, Facebook or Instagram",
    subtitle: "Links opened inside an app",
    tips: [
      "These apps often block the camera. Open the page in Chrome or Safari instead: tap ⋮ or the share icon, then “Open in browser”.",
    ],
  },
  {
    icon: Monitor,
    title: "No camera on your computer?",
    subtitle: "Continue on your phone",
    tips: [
      "Choose Continue on your phone and scan the QR code with your phone's camera. It works once, for 15 minutes, only for your account.",
      "No QR scanner? Sign in on your phone and open Get verified: your check carries on there.",
    ],
  },
] as const;

export default function VerificationHelpPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <main id="main-content" className="flex-1">
        <InfoHero
          title="Verification help"
          description="Fix common verification issues quickly."
          breadcrumbs={[{ label: "Verification", href: "/verification" }, { label: "Help" }]}
          actions={
            <Button asChild variant="trust-gold" size="lg" className={brandGoldButtonClassName}>
              <Link href="/verification">Continue verification</Link>
            </Button>
          }
        />

        <div className="container-page py-10 sm:py-14">
          <div className="max-w-4xl space-y-14">
            {/* ---------- The three badges ---------- */}
            <section aria-labelledby="badges-title">
              <SectionHeading
                id="badges-title"
                title="Three verification badges"
                lede="Each badge shows buyers what we reviewed. Start with ID reviewed."
              />
              <ul className="mt-6 grid gap-3 sm:grid-cols-3">
                {BADGE_KINDS.map((kind) => (
                  <li key={kind} className="surface-card flex gap-3 p-4 sm:flex-col sm:p-5">
                    <TrustPatchArt kind={kind} size="md" />
                    <div>
                      <h3 className="font-body text-base font-semibold text-foreground">
                        {TRUST_PATCH_COPY[kind].name}
                      </h3>
                      <p className="mt-1 text-sm leading-6 text-muted-foreground">
                        {TRUST_PATCH_COPY[kind].meaning}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm">
                <Link
                  href="/verification"
                  className="font-semibold text-link underline underline-offset-4"
                >
                  See your badges
                </Link>
                <Link
                  href="/trust-safety#badges"
                  className="font-semibold text-link underline underline-offset-4"
                >
                  How we review each badge
                </Link>
              </p>
            </section>

            {/* ---------- Steps overview ---------- */}
            <section aria-labelledby="steps-title">
              <SectionHeading
                id="steps-title"
                title="Getting ID reviewed"
                lede="Three steps, plus your area (needed to post). Have your South African Smart ID card or green ID book ready."
              />
              <ol className="mt-6 grid gap-3 sm:grid-cols-2">
                {STEPS.map((step, index) => (
                  <li key={step.name} className="surface-card flex gap-4 p-5">
                    <span className="icon-tile area-market-tile">
                      <step.icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div>
                      <p className="text-xs font-semibold text-link">Step {index + 1}</p>
                      <h3 className="font-body text-base font-semibold text-foreground">
                        {step.name}
                      </h3>
                      <p className="mt-1 text-sm leading-6 text-muted-foreground">
                        {step.description}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
              <div className="mt-3 flex gap-4 rounded-2xl border border-dashed border-border p-5">
                <span className="icon-tile bg-muted text-foreground">
                  <AREA.icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h3 className="font-body text-base font-semibold text-foreground">{AREA.name}</h3>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">{AREA.description}</p>
                </div>
              </div>
            </section>

            {/* ---------- Camera troubleshooting ---------- */}
            <section aria-labelledby="camera-title">
              <SectionHeading
                id="camera-title"
                title="Camera not opening?"
                lede="Allow camera access in your browser."
              />
              <div className="mt-6 grid gap-3 md:grid-cols-2">
                {CAMERA_HELP.map((group) => (
                  <div key={group.title} className="surface-card p-5">
                    <div className="flex items-center gap-3">
                      <span className="icon-tile bg-muted text-foreground">
                        <group.icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div>
                        <h3 className="font-body text-base font-semibold text-foreground">
                          {group.title}
                        </h3>
                        <p className="text-xs text-muted-foreground">{group.subtitle}</p>
                      </div>
                    </div>
                    <ul className="mt-4 space-y-2">
                      {group.tips.map((tip) => (
                        <li key={tip} className="flex gap-2.5 text-sm leading-6 text-foreground">
                          <span
                            aria-hidden="true"
                            className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-green-600 dark:bg-brand-green-400"
                          />
                          {tip}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              <p className="mt-4 rounded-2xl bg-muted/70 px-4 py-3 text-sm leading-6 text-muted-foreground">
                Photos are taken live with the camera on the verification page — photos from your
                gallery or files can&apos;t be used. Don&apos;t have a working camera? Ask a trusted
                person to borrow their phone for 2 minutes using &ldquo;Continue on your
                phone&rdquo;, or contact support for advice.
              </p>
            </section>

            {/* ---------- Rejection reasons ---------- */}
            <section aria-labelledby="rejections-title">
              <SectionHeading
                id="rejections-title"
                title="Common rejection reasons"
                lede="Find your reason and follow the tips."
              />
              <div className="mt-6 divide-y divide-border/70 overflow-hidden rounded-2xl border border-border/70 bg-card elev-xs">
                {REJECTIONS.map((entry) => (
                  <details key={entry.code} className="group">
                    <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 text-sm font-semibold text-foreground transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                      {entry.title}
                      <ChevronDown
                        className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
                        aria-hidden="true"
                      />
                    </summary>
                    <div className="px-5 pb-5">
                      <p className="text-sm leading-6 text-muted-foreground">{entry.description}</p>
                      <ul className="mt-3 space-y-2">
                        {entry.tips.map((tip) => (
                          <li key={tip} className="flex gap-2.5 text-sm leading-6 text-foreground">
                            <CheckCircle2
                              className="mt-1 h-4 w-4 shrink-0 text-meaning-ok"
                              aria-hidden="true"
                            />
                            {tip}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </details>
                ))}
              </div>
            </section>

            {/* ---------- Still stuck? ---------- */}
            <section
              aria-labelledby="stuck-title"
              className="hero-panel flex flex-col gap-5 p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8"
            >
              <div>
                <h2 id="stuck-title" className="font-display text-xl font-bold tracking-tight">
                  Still having trouble?
                </h2>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  Email{" "}
                  <a
                    href={`mailto:${SUPPORT_CONTACT_EMAIL}`}
                    className="font-semibold text-link underline underline-offset-4"
                  >
                    {SUPPORT_CONTACT_EMAIL}
                  </a>{" "}
                  and include your registered phone number.
                </p>
              </div>
              <Button asChild variant="outline" size="lg" className="shrink-0">
                <Link href="/contact?topic=verification_appeal">Appeal a decision</Link>
              </Button>
            </section>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
