import { z } from "zod";
import { requireStaff } from "@/lib/auth/require-staff";
import { PageHeader } from "@/components/layout/page-header";
import { AccountSearch } from "./account-search";

export const metadata = {
  title: "Accounts — Admin",
  description: "Find one account by its exact email address or account number.",
};

/** Accounts search (plan B3, owner decision O5): exact matches only, each
 * search recorded in the audit log. */
export default async function AdminAccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string | string[] }>;
}) {
  await requireStaff("enforcement:execute");
  // Filled in from a review's "Open account" link; staff still press Search,
  // because every search is recorded.
  const account = z.uuid().safeParse((await searchParams).account);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Accounts"
        description="Type an exact email address or account number. Every search is recorded in the audit log."
        breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Accounts" }]}
      />
      <AccountSearch initialQuery={account.data} />
    </div>
  );
}
