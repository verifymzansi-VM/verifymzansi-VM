import { Suspense } from "react";
import { redirect } from "next/navigation";
import { GrowthSection, GrowthSkeleton } from "@/components/admin/home/growth-section";
import { PageHeader } from "@/components/layout/page-header";
import { requireStaff } from "@/lib/auth/require-staff";

export const metadata = {
  title: "Growth — Admin",
  description: "Visits, accounts, posts and sales over time.",
};

export default async function GrowthPage() {
  const staff = await requireStaff("payments:view");
  // Admins only, whichever role holds the capability later; the database agrees.
  if (staff.role !== "admin") redirect("/admin");
  return (
    <div className="space-y-6">
      <PageHeader
        title="Growth"
        description="Visits, accounts, posts and sales over time. Only admins see this page."
        breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Growth" }]}
      />
      <Suspense fallback={<GrowthSkeleton />}>
        <GrowthSection />
      </Suspense>
    </div>
  );
}
