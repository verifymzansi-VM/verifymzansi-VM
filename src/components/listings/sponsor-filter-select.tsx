"use client";

import { Label } from "@/components/ui/label";
import { useFilterOrganisations } from "@/hooks/use-filter-organisations";

/**
 * The "Business Sponsor" filter (an organisation's tagged posts), the same
 * control as Mzansi Business's, for the Market and Tourism & Events filters.
 * It never changes the order of results.
 */
export function SponsorFilterSelect({
  id,
  value,
  onChange,
  className,
  disabled = false,
  desktopOnly = false,
}: {
  id: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  className: string;
  disabled?: boolean;
  desktopOnly?: boolean;
}) {
  const organisations = useFilterOrganisations(true, { desktopOnly });
  if (organisations.length === 0 && !value) return null;
  const known = organisations.some((org) => org.slug === value);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Business Sponsor</Label>
      <select
        id={id}
        className={className}
        value={value || ""}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value || undefined)}
      >
        <option value="">All posts</option>
        {value && !known ? <option value={value}>{value.replace(/-/g, " ")}</option> : null}
        {organisations.map((org) => (
          <option key={org.slug} value={org.slug}>
            {org.name}
          </option>
        ))}
      </select>
    </div>
  );
}
