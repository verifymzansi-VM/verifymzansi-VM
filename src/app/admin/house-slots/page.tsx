import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth/require-staff";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readHouseSlots, type HouseSlotHolder } from "@/lib/foundation/house-slots";
import { FoundationStaffCommandError } from "@/lib/foundation/staff-command";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";
import { createLogger } from "@/lib/utils/logger";
import { formatSaShortDate } from "@/lib/utils/format";

export const metadata = {
  title: "House slots — Admin",
  description: "Who holds house slots, how many and until when.",
};

const PATH = "/admin/house-slots";

/** House slots, read only (plan B3, owner cut 6: holders, count, end date). */
export default async function HouseSlotsPage() {
  await requireStaff("free_credit:view");
  let holders: HouseSlotHolder[];
  try {
    const { api } = await readFoundationServerSession();
    holders = await readHouseSlots(api);
  } catch (error) {
    if (error instanceof FoundationStaffCommandError && error.mfaRequired)
      redirect(staffVerifyHref("/staff/two-step", PATH));
    createLogger("HouseSlotsPage").error("House slots read failed");
    return (
      <div className="space-y-6">
        <Header />
        <p role="alert">
          House slots could not be loaded. Refresh to try again. This does not mean there are none.
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <Header />
      {holders.length === 0 ? (
        <p className="text-sm text-muted-foreground">No house slots are running.</p>
      ) : (
        <Card>
          <CardContent className="py-4">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-1 font-medium">Holder</th>
                  <th className="py-1 font-medium">Slots</th>
                  <th className="py-1 font-medium">Until</th>
                </tr>
              </thead>
              <tbody>
                {holders.map((h) => (
                  <tr key={`${h.holder}-${h.endsAt}`} className="border-t">
                    <td className="py-2">{h.holder}</td>
                    <td className="py-2">{h.slots}</td>
                    <td className="py-2">{formatSaShortDate(h.endsAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Header() {
  return (
    <PageHeader
      title="House slots"
      description="Granting and ending house slots stay the owner's database step, with a second administrator."
      breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "House slots" }]}
    />
  );
}
