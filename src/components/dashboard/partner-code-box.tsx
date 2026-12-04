import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readFoundationPartnerCodeBox } from "@/lib/foundation/partners";
import { PARTNER_LINK_DAYS } from "@/lib/partners/partner-agreement";
import { PartnerCodeForm } from "./partner-code-form";

const DAY_MS = 24 * 60 * 60 * 1000;

/** True once the account is older than the code-box window (unknown: false). */
function pastCodeWindow(createdAt: unknown): boolean {
  const signedUp = typeof createdAt === "string" ? Date.parse(createdAt) : Number.NaN;
  return Number.isFinite(signedUp) && Date.now() - signedUp > PARTNER_LINK_DAYS * DAY_MS;
}

/** "Were you referred by a partner?": shown on the dashboard only while the
 * member may still enter a partner's code (api.my_partner_code_box: within
 * 7 days of sign-up, before the first payment, while no partner is linked). */
export async function PartnerCodeBox() {
  try {
    const { api, user } = await readFoundationServerSession();
    // Past the window the box never opens: skip the database call.
    if (pastCodeWindow((user as { created_at?: unknown } | undefined)?.created_at)) return null;
    if (!(await readFoundationPartnerCodeBox(api)).open) return null;
  } catch {
    return null;
  }
  return <PartnerCodeForm />;
}
