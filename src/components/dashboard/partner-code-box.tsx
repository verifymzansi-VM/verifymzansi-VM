import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readFoundationPartnerCodeBox } from "@/lib/foundation/partners";
import { PartnerCodeForm } from "./partner-code-form";

/** "Were you referred by a partner?": shown on the dashboard only while the
 * member may still enter a partner's code (api.my_partner_code_box: within
 * 7 days of sign-up, before the first payment, while no partner is linked). */
export async function PartnerCodeBox() {
  try {
    const { api } = await readFoundationServerSession();
    if (!(await readFoundationPartnerCodeBox(api)).open) return null;
  } catch {
    return null;
  }
  return <PartnerCodeForm />;
}
