import Link from "next/link";
import { Mail } from "lucide-react";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { LegalBlocks, LegalDocument, type LegalSection } from "@/components/safety/legal-document";
import { LEGAL_CONTACT_EMAIL } from "@/lib/contact-email";
import { COMPANY_LEGAL_NAME, COMPANY_REGISTRATION_NUMBER } from "@/lib/legal/company-identity";
import { getTrustPublicConfig } from "@/lib/trust-public-config";

export const metadata = {
  title: "Privacy Policy",
  alternates: { canonical: "/privacy" },
  description:
    "How VerifyMzansi collects, uses, and protects your personal information. POPIA-compliant data practices.",
};

export default function PrivacyPolicyPage() {
  const trustConfig = getTrustPublicConfig();
  const evidenceRetentionSummary =
    "ID photos are deleted 30 days after the decision (and Didit's copy within 30 days of the final decision). See Data retention and deletion below for accepted, declined, closed, and banned accounts.";
  const evidenceRetentionBullets = [
    "• For fully automatic ID checks, we process your ID details without saving your ID number or ID photo. On approval we keep a one-way ID code and an encrypted selfie for the assigned verifier during business video calls. Your selfie is never your profile picture. The disclosure rules below still apply. Didit’s copy is scheduled for deletion after 30 days for approvals and 5 days for declines. The photo and encrypted number retention periods below apply where VerifyMzansi collected those records.",
    "• Accepted ID check: ID photos are deleted 30 days after the decision on your check, and Didit's copy is deleted within 30 days of the final decision (after any request for a person to look again). The selfie and encrypted ID number of an accepted check are kept while your account is open and deleted 90 days after you close it. The names on your ID, your verified phone numbers and a one-way code made from your ID number are kept for 5 years after your account closes, so a banned identity cannot sign up again.",
    "• Declined ID check: A check that is not accepted keeps only the one-way code: its photos are deleted 5 days after the decision (your time to ask a person to look again), then its ID number and names.",
    "• Banned account: If your ID number is banned, the one-way code is kept for 5 years from the ban; if your ID had been accepted, your selfie, encrypted ID number, the names on your ID and your verified phone numbers are kept for those 5 years too. Your ID photo is still deleted 30 days after the decision. If the ban is lifted, these are no longer kept for the ban.",
    "• Unfinished uploads and holds: Unfinished uploads are deleted after 90 days. An open report on your account or posts, a fraud hold or a legal hold pauses deletion.",
  ] as const;
  const dataHandlingRows = [
    {
      dataType: "Introductory-offer identity token",
      purpose: "Prevent repeated trial claims across accounts",
      recipients: "Restricted platform fraud-prevention workflows; never public",
      retention:
        "A keyed identity token is kept while your account is open and for 3 years after you close it, so the free post cannot be claimed twice",
      deletion: "Request a review through the data-rights workflow",
    },
    {
      dataType: "ID number",
      purpose: "Identity verification, duplicate-account checks, fraud prevention",
      recipients: "Our verification staff, and Didit when your check runs through it",
      retention: evidenceRetentionSummary,
      deletion: "Deleted with the case evidence; open fraud or legal holds pause deletion",
    },
    {
      dataType: "ID document image",
      purpose: "Evidence review and identity matching",
      recipients: "Our verification staff, and Didit when your check runs through it",
      retention: evidenceRetentionSummary,
      deletion: "Reviewed against fraud, dispute, accounting, and legal-hold obligations",
    },
    {
      dataType: "Selfie image",
      purpose:
        "Taken live with your camera on our page (photos from your gallery or files are refused) and compared with your ID photo by our staff, or by Didit when your check runs through it",
      recipients: "Our verification staff, and Didit when your check runs through it",
      retention: evidenceRetentionSummary,
      deletion: "Close your account (deleted 90 days later) or ask through the data-rights form",
    },
    {
      dataType: "Phone number",
      purpose: "OTP checks, account recovery, safety contact, and posting accountability",
      recipients: "Africa's Talking (SMS codes), internal platform systems, and support reviewers",
      retention:
        "Kept while your account is open. A number you remove is deleted 30 days later. When an account with a reviewed ID closes, its verified numbers are kept for 5 years with the identity record. If an account is banned, the numbers it verified are kept for 5 years (or until the ban is lifted) so they cannot be used to verify again",
      deletion: "Update or delete through account/data-rights workflow where legally allowed",
    },
    {
      dataType: "Location",
      purpose: "The province and city you give us, shown on your profile and posts",
      recipients: "Internal platform systems and infrastructure providers",
      retention:
        "Your home area is deleted 30 days after you close your account; a post's area goes with the post",
      deletion: "Remove from profile/listing or request correction/deletion",
    },
    {
      dataType: "Business verification files",
      purpose:
        "CIPC registered and Viewed by VerifyMzansi checks: CIPC documents, applicant and director IDs, call notes and visit photos",
      recipients: "Restricted business-verification reviewers; never public",
      retention:
        "Business check files expire within 30 days of upload even without a decision. Holds may delay deletion. Call notes are deleted 30 days after the decision. The verified company name, number and role can be reused on the same account until expiry, even if you remove a post. Badges last 12 months. We delete the check record 12 months after the badge ends or once older checks of the business are gone.",
      deletion: "Request through the data-rights workflow; calls are not recorded",
    },
    {
      dataType: "Organisation links",
      purpose:
        "Show the tag of a sponsor, programme or membership body you join (with your consent) on your paid posts",
      recipients:
        "The organisation you join: your business name, your posts and their status; never your ID, selfie or phone",
      retention:
        "Kept while your account is open; the organisation's reason for ending a link is kept with it",
      deletion: "Leave the organisation on your Affiliations page, or close your account",
    },
    {
      dataType: "Payment data",
      purpose: "Checkout, slots and packages, accounting, refunds, and dispute handling",
      recipients: "Ozow (payment provider), our accounting records, and platform support",
      retention:
        "Kept for 7 years after the end of the tax year (1 March to the end of February) in which the payment was made, as company and tax law require",
      deletion: "Handled under provider rules and platform legal/accounting obligations",
    },
  ] as const;
  const textSections = [
    {
      id: "who-we-are",
      navLabel: "Who we are",
      title: "Who we are",
      content: [
        `VerifyMzansi is run by ${trustConfig.legalName ?? COMPANY_LEGAL_NAME}, registration number ${trustConfig.cipcNumber ?? COMPANY_REGISTRATION_NUMBER}, a private company registered in South Africa. It is the responsible party for your personal information under POPIA.`,
        `Our registered address is the one recorded at CIPC. Legal notices go to ${LEGAL_CONTACT_EMAIL}. For anything about your personal information, contact our Information Officer (below).`,
      ],
    },
    {
      id: "information-we-collect",
      navLabel: "What we collect",
      title: "Information we collect",
      content: [
        "We collect information you provide directly:",
        "• Account information (name, email, phone number)",
        "• Verification documents (ID number, selfie, location)",
        "• Listing content (titles, descriptions, images, pricing)",
        "• Communication records and payment information handled by Ozow and payment providers",
        "We also collect device/browser info, IP address, and usage data automatically.",
        "Some information comes from others: Google (only if you sign in with Google, which shares your name and email with us), Didit (the result of your ID check), Ozow (whether a payment went through), CIPC's public register (business checks), and people who send you enquiries or report a post.",
        "Giving us information is voluntary, but some of it is needed. You can browse without an account. To post, you must confirm your email and phone and have your ID reviewed; without them you cannot post. Tax law (the Tax Administration Act) requires us to keep payment and invoice records.",
        "Error monitoring: when something breaks, Sentry records technical details of the error. We do not record replays of your screen.",
        "Showroom area: when you open a page with a showroom, we estimate your province and city from your internet connection so we can show posts near you first. It is used only for that page and is not stored.",
      ],
    },
    {
      id: "cookies",
      navLabel: "Cookies",
      title: "Cookies and browser storage",
      content: [
        "• Needed to run the site: sign-in cookies that keep you signed in, a form-protection cookie (vm_csrf, 12 hours), and short-lived cookies for phone codes, password recovery and continuing your ID check on your phone. Cloudflare may add its own security cookies to stop bots.",
        "• View and like counting: after a quick Cloudflare bot check, your browser receives a signed random viewer cookie (vmz_viewer, kept for 1 year) so each post counts you once per day without tracking you across days. Daily view tokens expire within 3 days, and we never store your IP address with view counts. Likes made while signed out use a non-reversible token so you can undo them; likes made while signed in stay with your account and are deleted if you close it. Views of your own posts and staff views are excluded, and post owners only ever see totals.",
        "• Where you came from: if you arrive through a partner's, organisation's or campaign link, or from a search engine or social media site, a cookie (vm_acq, 30 days) remembers the code or campaign, the page you landed on and the site that sent you, so a partner can be credited and we can see which channels bring sign-ups. If you sign up, this is stored with your account and deleted with it.",
        "• Visitor statistics: Cloudflare Web Analytics counts visits and shows us which pages are opened, how fast they load, the site a visitor came from, and the country, browser and type of device. It sets no cookie, keeps nothing on your device and does not store your IP address. We only see totals, never who visited, and visitors in the European Economic Area, the United Kingdom and Switzerland are left out.",
        "• Browser storage: your browser notes the posts you viewed in the last 30 minutes and the posts you liked, so they count once, and keeps settings such as your theme and unsent post drafts. It stays on your device.",
      ],
    },
    {
      id: "verification-data",
      navLabel: "Verification data",
      title: "How verification data is used",
      content: [
        "ID numbers, ID document images, selfies, phone numbers, and location data are used to run verification checks, reduce fraud, review account safety, and support legal compliance.",
        "We check IDs in one of two ways, which we set: our own staff review them, or Didit, our independent verification partner, checks your ID and face. Didit also notes the network address and kind of device used for the check, which we compare with where the check started in staff-assisted mode. On the ID step we tell you when Didit is used and ask for your consent first. Didit's result may be applied automatically; if it declines you, you can contact support to ask a person to look again within 5 days. We do not check IDs against Home Affairs or run criminal or credit checks.",
        "Businesses can also ask for two optional verification badges. CIPC registered: we check CIPC's records that the company is In Business and that the person running the profile is a director or confirmed representative. Viewed by VerifyMzansi: we view the business in person or the business or Market item on a WhatsApp video call. During your appointment the assigned verifier uses your verified phone number and compares your face with the selfie from your reviewed account. We log selfie access and do not record calls. Without these badges, business-profile signals refer only to the person running the profile.",
        "Verification does not guarantee that a person, business profile, product, rental, event, job, or transaction is safe. It only means specific platform checks were completed or reviewed.",
      ],
    },
    {
      id: "public-information",
      navLabel: "What others can see",
      title: "What other people can see",
      content: [
        "Anyone can browse VerifyMzansi without signing in. Signing in is only needed to post.",
        "• Your public name is the first letter of your first name and your surname (for example, T. Dlamini). Middle names are left out. Only our staff see your full legal name.",
        "• Businesses: the phone, WhatsApp and email a business chooses to show are visible to every visitor. A street address shows only if the business publishes it; otherwise we show suburb, city and province.",
        "• Private sellers and event posters: your number stays hidden behind a Show number button. Any visitor can tap it after a quick bot check; taps are limited per visitor to make numbers hard to collect in bulk.",
        "• Your ID number, ID images, selfie and verification files are never shown publicly.",
        "We may show and share your posts (text, photos and videos) to run and promote VerifyMzansi, as our Terms allow. This ends when the post is deleted.",
      ],
    },
    {
      id: "retention",
      navLabel: "Retention & deletion",
      title: "Data retention and deletion",
      content: [
        "We retain account data while your account is active. After account deletion, some records may be retained for fraud prevention, accounting, dispute handling, legal obligations, or platform integrity before deletion or anonymisation.",
        "Posts are deleted 3 days after their slot ends or after you mark them sold, and events when they end, together with their photos, videos and enquiries. A pending payment, an open report or a legal hold can delay deletion.",
        "Enquiries are deleted with the post, or 1 year after they were sent. Notices in your account are deleted after 90 days. Messages sent through the contact form are deleted 12 months after they are resolved.",
        ...evidenceRetentionBullets,
        "Staff access logs, moderation records and closed reports are kept for 2 years. Requests from authorities about you are logged and kept while your account exists and for 5 years after it closes. Sign-in and security records are kept for up to 180 days. For a data-rights request, your contact details are removed within 30 days after it is closed and the record of it is kept for 3 years.",
        "When you close your account, you are signed out at once and your posts leave public view within minutes. Thirty days later your account, posts, enquiries and media are erased, and your home area, your records of accepting our Terms, your email choices and your social media sharing choices are deleted. Payments and invoices are kept for tax and accounting, no longer linked to your account; an invoice made out to you keeps the name, address and registration number on it. Erasure waits while a payment, refund or invoice is unresolved, a report on your account or posts is open, or a fraud or legal hold applies. Limited records may remain where the law, abuse prevention or an unresolved dispute requires it.",
        "Our database backups are kept for 35 days, so deleted information leaves them within 35 days.",
      ],
    },
    {
      id: "popia-rights",
      navLabel: "Your POPIA rights",
      title: "Your rights under POPIA",
      content: [
        "As a data subject in South Africa, you have the right to:",
        "• Access your personal information we hold",
        "• Request correction or deletion of your data",
        "• Object to processing of your data",
        "• Request information about the parties who received your personal information",
        "• Ask a person to look again at an automatic ID decision, within 5 days",
        "• Lodge a complaint with the Information Regulator: inforegulator.org.za (complaints through its eServices portal), enquiries@inforegulator.org.za",
        "Signed-in members can use our data-rights form for access, correction, deletion, and objection requests. To request recipient information — or if you do not have an account — email our Information Officer at privacy@verifymzansi.com.",
      ],
    },
    {
      id: "business-outreach",
      navLabel: "Business outreach",
      title: "One-time outreach to South African businesses",
      content: [
        "When launching in a local area, we may collect a business's publicly published contact details (from its own website, public business directory, or public business page) to send a single POPIA section 69 permission request inviting it to hear about VerifyMzansi.",
        "We always state where we found those details, never follow up if a business does not reply, and record any opt-out or refusal on our Do-Not-Contact list indefinitely so we never contact that business again. Unanswered outreach records are deleted after 6 months.",
        `Any business may object or ask to be removed at any time by replying "No" to the message or emailing ${trustConfig.informationOfficerEmail}.`,
      ],
    },
    {
      id: "security",
      navLabel: "Security & access",
      title: "Data security and access",
      content: [
        "We use encryption in transit, restricted verification storage, signed access paths, audit controls, and operational access limits for sensitive verification files.",
        "Only authorised personnel with a platform safety, support, verification, legal, or security reason should access ID, selfie, or location evidence.",
        "If we discover a data breach that may affect your personal information, we will investigate, contain the incident, preserve evidence, notify affected users and/or regulators where required, and publish follow-up guidance when appropriate.",
      ],
    },
    {
      id: "third-parties",
      navLabel: "Third parties",
      title: "Third parties",
      content: [
        "These providers work for us under written agreements and receive only what they need:",
        "• Supabase: our database and sign-in (London, United Kingdom)",
        "• Cloudflare: hosting, security and bot checks, our account emails to you (such as confirming your email address or resetting your password), and storage for photos, videos and ID files (ID files are kept private and stored in Western Europe). Cloudflare is a United States company, and its network may handle a visit at a data centre near you",
        "• Didit: ID and face checks, when we use it (stored in Ireland, European Union; some of its own providers are in the United States)",
        "• Resend: our other emails to you, such as receipts and notices, and account emails when needed (sent from Ireland, European Union; records stored in the United States)",
        "• Zoho: the inbox for emails you send us (United States)",
        "• Africa's Talking: SMS codes (Kenya)",
        "• Sentry: error reports (United States)",
        "• Google: if you sign in with Google, and for the face guide of the selfie camera, which your browser downloads from Google, so Google sees your network address but never your photos (United States)",
        "Ozow receives your payment details when you pay and handles them under its own rules; we receive the payment result.",
        "Information may therefore go outside South Africa, to the United Kingdom, the European Union, the United States and Kenya. We use only providers bound by agreements that protect it to a standard substantially similar to POPIA (section 72).",
      ],
    },
    {
      id: "social-media",
      navLabel: "Our social media",
      title: "Our social media",
      content: [
        "We run official accounts on Facebook, Instagram, TikTok and YouTube. Links to them open those platforms, whose own privacy policies apply. Our website does not use their tracking pixels or embedded feeds.",
        "Those platforms are not our service providers: we publish there only when you choose yes for a post. Then we publish its public parts, and those platforms store them outside South Africa under their own terms.",
        "We record your choice, when you made it and the wording you saw, and we keep a log of what we published and when we removed it. We keep your choices while your account exists and delete them 30 days after it closes, unless a legal hold applies. We delete log entries 12 months after a share is removed.",
        `You can change your choice in your dashboard; a change to no also starts removal. To ask about a share, contact our Information Officer at ${trustConfig.informationOfficerEmail}.`,
      ],
    },
  ] as const;

  const sections: LegalSection[] = [
    ...textSections.map((section) => ({
      id: section.id,
      navLabel: section.navLabel,
      title: section.title,
      content: <LegalBlocks paragraphs={section.content} />,
    })),
    {
      id: "sensitive-data",
      navLabel: "Sensitive data table",
      title: "Sensitive data handling",
      content: (
        <div className="space-y-4">
          <ul className="grid gap-3" aria-label="Sensitive data handling">
            {dataHandlingRows.map((row) => (
              <li key={row.dataType} className="surface-card p-4 sm:p-5">
                <h3 className="font-body text-base font-semibold text-foreground">
                  {row.dataType}
                </h3>
                <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                  {[
                    ["Why collected", row.purpose],
                    ["Who receives it", row.recipients],
                    ["Storage period", row.retention],
                    ["Deletion process", row.deletion],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs font-semibold text-muted-foreground">{label}</dt>
                      <dd className="mt-1 leading-6 text-foreground">{value}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          <p className="max-w-prose text-[15px] leading-7 text-foreground">
            Comparing your selfie with your ID photo can use biometric information, which POPIA
            treats as special personal information. We use it only to confirm who you are and to
            prevent fraud, and we ask for your consent first, whether Didit or our staff compare the
            photos. It is never shown publicly.
          </p>
        </div>
      ),
    },
    {
      id: "contact",
      navLabel: "Contact the Information Officer",
      title: "Data subjects & contact",
      content: (
        <div className="max-w-prose space-y-4">
          <p className="text-[15px] leading-7 text-foreground">
            To exercise your rights under POPIA, contact our Information Officer first. If needed,
            you can continue with the signed-in data rights form.
          </p>
          <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
            <a
              href={`mailto:${trustConfig.informationOfficerEmail}`}
              className="inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-semibold text-link underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 dark:text-brand-gold-300 dark:hover:text-brand-gold-100"
            >
              <Mail className="h-4 w-4" aria-hidden="true" />
              {trustConfig.informationOfficerEmail}
            </a>
            <Link
              href="/dsar"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-input bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              Open signed-in data rights form
            </Link>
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
          title="Privacy Policy"
          meta="Updated December 2026"
          description="How we collect, use and protect your personal information under POPIA."
          breadcrumbs={[{ label: "Privacy Policy" }]}
          summary={
            <p>
              In plain terms: you can browse VerifyMzansi without an account. To post, we review
              your South African ID and live selfie privately — they are never shown publicly, and
              ID photos are deleted 30 days after the decision. We never sell your personal
              information.
            </p>
          }
          sections={sections}
        />
      </main>

      <Footer />
    </div>
  );
}
