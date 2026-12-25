import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { InfoHero } from "@/components/safety/info-hero";
import { Button } from "@/components/ui/button";
import { AcceptInviteButton, JoinInviteForm } from "./accept-invite-button";
import { foundationServerPublicApi } from "@/lib/foundation/server-public";
import { previewFoundationOrganisationInvite } from "@/lib/foundation/organisations";
import {
  readFoundationServerSession,
  FoundationServerSessionError,
} from "@/lib/foundation/server-session";
import { foundationVerificationStatusSchema } from "@/lib/foundation/verification-status";

export const metadata: Metadata = {
  title: "Programme administrator invitation",
  robots: { index: false, follow: false },
  // The invitation token is in the URL; never pass it on to other sites.
  referrer: "no-referrer",
};
export const dynamic = "force-dynamic";

type Preview = {
  organisationName: string;
  email: string | null;
  expiresAt: string;
  status: "open" | "used" | "revoked" | "expired" | "inactive";
  purpose: "admin" | "business";
  forYou: boolean;
};

const STATUS_COPY: Record<Exclude<Preview["status"], "open">, string> = {
  used: "This invitation has already been accepted.",
  revoked: "This invitation was replaced or withdrawn. Ask VerifyMzansi for a new link.",
  expired: "This invitation has expired. Ask VerifyMzansi for a new link.",
  inactive: "This programme is not active at the moment.",
};

const date = new Intl.DateTimeFormat("en-ZA", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "Africa/Johannesburg",
});

/** The signed-in member's session, or null when signed out. */
async function readSession() {
  try {
    return await readFoundationServerSession();
  } catch (error) {
    if (!(error instanceof FoundationServerSessionError) || error.status === 503) throw error;
    return null;
  }
}

/**
 * Landing page for an organisation invitation: a sponsor administrator
 * invitation, or an organisation's invitation to a business. Opening the link
 * only shows what is being offered; accepting needs a signed-in,
 * identity-reviewed member and an explicit click. Whether an administrator
 * invitation is for the signed-in member is decided by the database, which
 * compares the invited email; the page sees only its masked form.
 */
export default async function OrganisationInvitePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  const current = await readSession();
  let preview: Preview | null = null;
  if (typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token)) {
    const data = await previewFoundationOrganisationInvite(
      current?.api ?? foundationServerPublicApi(),
      { token }
    );
    if (data)
      preview = {
        organisationName: data.organisation_name,
        email: data.email,
        expiresAt: data.expires_at,
        status: data.status,
        purpose: data.purpose ?? "admin",
        forYou: data.for_you ?? false,
      };
  }

  const returnUrl = encodeURIComponent(`/organisation-invite?token=${token ?? ""}`);
  const business = preview?.purpose === "business";
  let verified = false;
  if (current && preview?.status === "open" && (business || preview.forYou)) {
    const { data, error } = await current.api.rpc("get_my_verification_case", {}, { get: false });
    if (error) throw new Error("Verification status could not be loaded");
    verified = foundationVerificationStatusSchema.parse(data).verified;
  }

  let body: React.ReactNode;
  if (!preview) {
    body = (
      <p className="text-muted-foreground">
        This invitation link is not valid. Check that you copied the whole link.
      </p>
    );
  } else if (preview.status !== "open") {
    body = <p className="text-muted-foreground">{STATUS_COPY[preview.status]}</p>;
  } else if (!current) {
    body = (
      <div className="space-y-4">
        <p className="text-muted-foreground">
          {business ? (
            <>Sign in to continue.</>
          ) : (
            <>
              Sign in with <strong>{preview.email}</strong> to continue.
            </>
          )}{" "}
          New to VerifyMzansi? Create an account
          {business ? "" : " with that email"} and complete identity review, then open this link
          again — it stays valid until it expires.
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild className="h-11 rounded-full">
            <Link href={`/login?returnUrl=${returnUrl}`}>Sign in</Link>
          </Button>
          <Button asChild variant="outline" className="h-11 rounded-full">
            <Link href="/register">Create an account</Link>
          </Button>
        </div>
      </div>
    );
  } else if (!business && !preview.forYou) {
    body = (
      <p className="text-muted-foreground">
        Sign in with the invited email address. This invitation was sent to{" "}
        <strong>{preview.email}</strong>; sign out and sign in with that address to accept it.
      </p>
    );
  } else if (!verified) {
    body = (
      <div className="space-y-4">
        <p className="text-muted-foreground">
          {business
            ? "Finish your ID review first."
            : "Programme administrators must complete VerifyMzansi identity review first."}{" "}
          Come back to this link once your review is approved.
        </p>
        <Button asChild className="h-11 rounded-full">
          <Link href="/verification">Complete identity review</Link>
        </Button>
      </div>
    );
  } else if (business) {
    body = <JoinInviteForm token={token as string} organisationName={preview.organisationName} />;
  } else {
    body = (
      <AcceptInviteButton token={token as string} organisationName={preview.organisationName} />
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main id="main-content" className="flex-1 scroll-mt-24">
        <InfoHero
          title={
            preview
              ? business
                ? `${preview.organisationName} invites your business`
                : `Manage ${preview.organisationName}`
              : "Programme invitation"
          }
          description={
            business
              ? "Join to show the organisation's tag on your paid posts. The organisation decides who it lists; VerifyMzansi reviews every person's ID."
              : "Programme administrators approve which businesses join, manage supported places and download activity reports."
          }
          breadcrumbs={[{ label: "Programme invitation" }]}
        />
        <section className="container-page py-10">
          <div className="max-w-2xl space-y-5">
            {preview?.status === "open" ? (
              <dl className="grid gap-3 rounded-2xl border p-4 text-sm sm:grid-cols-2">
                {preview.email ? (
                  <div>
                    <dt className="text-muted-foreground">Invitation sent to</dt>
                    <dd className="break-all font-semibold">{preview.email}</dd>
                  </div>
                ) : null}
                <div>
                  <dt className="text-muted-foreground">Link expires</dt>
                  <dd className="font-semibold">{date.format(new Date(preview.expiresAt))} SAST</dd>
                </div>
              </dl>
            ) : null}
            {body}
            <p className="text-xs text-muted-foreground">
              Administrators never see identity documents, selfies, phone numbers of individuals or
              private messages.
            </p>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
