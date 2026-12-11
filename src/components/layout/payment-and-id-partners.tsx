import { Fingerprint, LockKeyhole } from "lucide-react";
import { PartnerLogo } from "@/components/shared/partner-logo";

/**
 * The footer's partner block: payments go through Ozow, and ID checks are
 * done by our team or Didit (the ID check setting picks which, so both are
 * named). Plain facts, not an endorsement; no links to either company.
 */
const PARTNERS = [
  { partner: "ozow", role: "Secure payments", icon: LockKeyhole },
  { partner: "didit", role: "ID checks, with our team", icon: Fingerprint },
] as const;

export function PaymentAndIdPartners() {
  return (
    <div className="mt-10">
      <h3 className="text-sm font-semibold text-white/85">Payment and ID check partners</h3>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-4">
        {PARTNERS.map(({ partner, role, icon: Icon }) => (
          <li key={partner} className="flex flex-col gap-2">
            <PartnerLogo partner={partner} className="ring-white/30" />
            <span className="flex items-center gap-1.5 text-xs font-medium text-white/75">
              <Icon aria-hidden="true" className="h-3.5 w-3.5 text-brand-gold-300" />
              {role}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
