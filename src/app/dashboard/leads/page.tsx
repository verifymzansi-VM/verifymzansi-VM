import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { LeadsFeed, type LeadRow } from "@/components/dashboard/leads-feed";
import { restoredOwnerEnquiries } from "@/lib/foundation/restored-inbox-server";
import { readFoundationServerUser } from "@/lib/foundation/server-session";

export const metadata = {
  title: "Enquiries",
  description: "View and reply to buyer and customer enquiries for your posts.",
};

export default async function LeadsPage() {
  // The account the sign-in gate already verified for this request.
  const user = await readFoundationServerUser();
  if (!user) redirect("/login");
  const nativeLeads = await restoredOwnerEnquiries(user.id);
  const rows = nativeLeads as unknown as LeadRow[];
  const titles = new Map<string, { title: string }>();
  for (const row of nativeLeads) {
    if (row.listings) titles.set(`${row.target_type}:${row.target_id}`, row.listings);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Enquiries"
        description="Quick replies help customers choose you."
        breadcrumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "Enquiries" }]}
      />

      <LeadsFeed
        initialLeads={rows.map((row) => ({
          ...row,
          listings: titles.get(`${row.target_type}:${row.target_id}`) ?? null,
        }))}
        ownerColumn="owner_id"
        ownerId={user.id}
      />
    </div>
  );
}
