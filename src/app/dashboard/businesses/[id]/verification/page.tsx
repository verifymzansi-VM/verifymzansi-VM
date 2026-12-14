import { notFound } from "next/navigation";

import { PageHeader } from "@/components/layout/page-header";
import { OwnerVerificationPanel } from "@/components/business-verification/owner-verification-panel";

export const metadata = {
  title: "Verify your post",
  description: "Get the CIPC registered and Viewed by VerifyMzansi badges for your business.",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BusinessVerificationPage({
  params,
  searchParams,
}: {
  searchParams: Promise<{ check?: string }>;
  params: Promise<{ id: string }>;
}) {
  const { check } = await searchParams;
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Verify your post"
        description="Badges show buyers what VerifyMzansi has checked."
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Verification", href: "/verification" },
          { label: "Verify" },
        ]}
      />
      <OwnerVerificationPanel businessId={id} initialCheck={check === "cipc" ? "cipc" : "seen"} />
    </div>
  );
}
