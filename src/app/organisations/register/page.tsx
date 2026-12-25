import type { Metadata } from "next";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { InfoHero } from "@/components/safety/info-hero";
import { RegisterInstitutionForm } from "./register-institution-form";

export const metadata: Metadata = {
  title: "Register your institution",
  description:
    "Chambers, professional bodies and business or tourism associations list their members on VerifyMzansi for free.",
  alternates: { canonical: "/organisations/register" },
};

/**
 * Register your institution (checklist item 88): an ID-reviewed member sends
 * the institution's details and a letter on letterhead; VerifyMzansi phones
 * the institution's switchboard before approving it.
 */
export default function RegisterInstitutionPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main id="main-content" className="flex-1 scroll-mt-24">
        <InfoHero
          title="Register your institution"
          description="Chambers, professional bodies and business or tourism associations list their members for free; each business pays for its own posts."
          breadcrumbs={[{ label: "Business Sponsors", href: "/sponsors" }, { label: "Register" }]}
        />
        <section className="container-page py-10">
          <div className="max-w-2xl">
            <RegisterInstitutionForm />
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
