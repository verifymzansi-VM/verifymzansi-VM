import Link from "next/link";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth/require-staff";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { AdminCard } from "@/components/admin/commercial/commercial-action";
import { PackageMoveAttention } from "@/components/admin/commercial/package-move-attention";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readStaffPackages, type StaffPackage } from "@/lib/foundation/staff-packages";
import {
  readStaffPackageMoveFailures,
  type PackageMoveFailure,
} from "@/lib/foundation/package-move-failures";
import { FoundationStaffCommandError } from "@/lib/foundation/staff-command";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";
import { createLogger } from "@/lib/utils/logger";
import { formatSaLongDate, formatZARShort } from "@/lib/utils/format";

export const metadata = {
  title: "Packages — Admin",
  description: "Every Multi-listing package: owner, slots, dates, team, purchases and problems.",
};
export const dynamic = "force-dynamic";

const PATH = "/admin/packages";

const PROBLEMS: Record<StaffPackage["problems"][number], string> = {
  invoice_unpaid: "Package invoice not paid",
  post_move_failing: "A post move keeps failing",
  renewal_refund_waiting: "Renewal cancelled: refund it in full",
};

const CATEGORIES: Record<string, string> = {
  slot_package: "Package",
  slot_package_add: "Added slots",
  slot_package_renewal: "Renewal",
};

const date = (value: string | null) => (value ? formatSaLongDate(value) : "—");

/**
 * Packages (plan B4, part 5; items 26 and 1): every Multi-listing package,
 * those with a problem first. Read only: invoices and refunds stay with the
 * tools on Payments & refunds. Packages cannot be transferred.
 */
export default async function StaffPackagesPage() {
  await requireStaff("payments:view");
  let packages: StaffPackage[];
  let moves: PackageMoveFailure[] | null = null;
  try {
    const { api } = await readFoundationServerSession();
    [packages, moves] = await Promise.all([
      readStaffPackages(api),
      readStaffPackageMoveFailures(api).catch((error: unknown) => {
        createLogger("StaffPackagesPage").warn("Package moves unavailable", { error });
        return null;
      }),
    ]);
  } catch (error) {
    if (error instanceof FoundationStaffCommandError && error.mfaRequired)
      redirect(staffVerifyHref("/staff/two-step", PATH));
    createLogger("StaffPackagesPage").error("Packages read failed");
    return (
      <div className="space-y-6">
        <Header />
        <p role="alert">
          Packages could not be loaded. Refresh to try again. This does not mean there are none.
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <Header />
      {moves ? (
        <PackageMoveAttention failures={moves} />
      ) : (
        <p role="alert" className="text-sm text-destructive">
          Package moves could not be loaded. Reload the page.
        </p>
      )}
      {packages.length === 0 ? (
        <p className="text-sm text-muted-foreground">No Multi-listing packages yet.</p>
      ) : (
        <ul className="space-y-4" aria-label="Packages">
          {packages.map((item) => (
            <li key={item.id}>
              <PackageCard item={item} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PackageCard({ item }: { item: StaffPackage }) {
  return (
    <AdminCard
      title={`${item.owner_name ?? "Member"} · ${item.places} slots · ${item.term_days} days`}
      description={`${item.state === "running" ? "Running" : "Ended"} · ${date(item.starts_at)} to ${date(item.ends_at)} · ${item.posts} posts · package ${item.id.slice(0, 8)}`}
    >
      {item.problems.length ? (
        <div className="flex flex-wrap gap-2">
          {item.problems.map((problem) => (
            <Badge key={problem} variant="rejected">
              {PROBLEMS[problem]}
            </Badge>
          ))}
          <Link href="/admin/payments" className="text-sm font-medium text-link underline">
            Open Payments &amp; refunds
          </Link>
        </div>
      ) : null}
      <dl className="grid gap-1 text-sm sm:grid-cols-[10rem_1fr]">
        <dt className="text-muted-foreground">Team</dt>
        <dd>
          {item.team.length
            ? item.team.map((member) => member.name ?? "Member").join(", ")
            : "Owner only"}
        </dd>
        <dt className="text-muted-foreground">Renewal</dt>
        <dd>
          {item.renewal
            ? `${item.renewal.slots} slots, ${date(item.renewal.starts_at)} to ${date(item.renewal.ends_at)}${item.renewal.cancel_requested_at ? `; cancel asked ${date(item.renewal.cancel_requested_at)}` : ""}`
            : "None"}
        </dd>
      </dl>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">Purchase</th>
              <th className="py-1 font-medium">Reference</th>
              <th className="py-1 font-medium">Slots</th>
              <th className="py-1 font-medium">Amount</th>
              <th className="py-1 font-medium">Payment</th>
              <th className="py-1 font-medium">Slots state</th>
              <th className="py-1 font-medium">Runs</th>
            </tr>
          </thead>
          <tbody>
            {item.lines.map((line) => (
              <tr key={line.payment_line_id} className="border-t">
                <td className="py-2">
                  {CATEGORIES[line.category] ?? line.category}
                  {line.cancel_requested_at ? (
                    <span className="block text-xs text-destructive">
                      {`Cancel asked ${date(line.cancel_requested_at)}`}
                    </span>
                  ) : null}
                </td>
                <td className="py-2 font-mono text-xs">{line.merchant_reference}</td>
                <td className="py-2">{line.slots}</td>
                <td className="py-2">{formatZARShort(Number(line.amount_cents))}</td>
                <td className="py-2">
                  {line.payment_status === "complete" ? "paid" : line.payment_status}
                  {line.paid_at ? ` ${date(line.paid_at)}` : ""}
                </td>
                <td className="py-2">{line.grant_status.replace(/_/g, " ")}</td>
                <td className="py-2">{`${date(line.starts_at)} to ${date(line.ends_at)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AdminCard>
  );
}

function Header() {
  return (
    <PageHeader
      title="Packages"
      description="Unpaid invoices and refunds are handled on Payments & refunds. Packages cannot be transferred."
      breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Packages" }]}
    />
  );
}
