import type { ReactNode } from "react";
import { SocialBrandIcon } from "@/components/icons/social-brand-icons";
import { getOfficialSocialLinks, type OfficialSocialLinkConfig } from "@/lib/official-social-links";
import { cn } from "@/lib/utils";

interface OfficialSocialLinksProps {
  links: OfficialSocialLinkConfig;
  title?: string;
  /** `dark` on the dark-green footer, `light` on a normal card. */
  tone?: "dark" | "light";
  /**
   * `block` (the default): a "Follow us" heading, then logo and account name
   * for each account. `row`: a short line, then a compact row for the
   * dark-green "launching soon" pop-up: logos only under 390 px wide, logos and
   * account names from 390 px wide. `tone` does not apply to `row`.
   */
  variant?: "block" | "row";
  /** The heading level that fits the surrounding page outline. */
  headingLevel?: 2 | 3;
  /** `block` only: a short line between the heading and the accounts. */
  description?: ReactNode;
  className?: string;
  titleClassName?: string;
}

const TITLE_CLASS = {
  dark: "text-sm font-semibold text-white/85",
  light: "font-body text-base font-semibold text-foreground",
} as const;

const LINK_CLASS = {
  dark: "text-white hover:text-brand-gold-300 focus-visible:ring-brand-green-300 focus-visible:ring-offset-2 focus-visible:ring-offset-brand-green-950",
  light: "text-foreground hover:text-link focus-visible:ring-ring",
} as const;

const ROW_LINK_CLASS =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-md text-sm font-semibold text-white/85 transition-colors duration-200 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white min-[390px]:justify-start";

/**
 * "Follow us": each official account as the platform's own logo and our
 * account name. Two accounts per row where there is room, one per row in a
 * narrow column. Links are text links (never a filled button) and open the
 * platform in a new tab.
 */
export function OfficialSocialLinks({
  links,
  title = "Follow us",
  tone = "light",
  headingLevel = 2,
  variant = "block",
  description,
  className,
  titleClassName,
}: OfficialSocialLinksProps) {
  const socialLinks = getOfficialSocialLinks(links);

  if (socialLinks.length === 0) {
    return null;
  }

  if (variant === "row") {
    return (
      <div className={className}>
        <p className={titleClassName ?? "text-sm text-white/75"}>{title}</p>
        {/* Four logos in one row on the narrowest phones (names do not fit
            beside each other under 390 px); two accounts per row with their names from 390 px. */}
        <ul className="mx-auto mt-2 grid w-fit grid-cols-4 gap-x-3 min-[390px]:grid-cols-[auto_auto] min-[390px]:gap-x-5">
          {socialLinks.map((link) => (
            <li key={link.key}>
              <a
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${link.handle} on ${link.label} (opens in a new tab)`}
                className={ROW_LINK_CLASS}
              >
                <SocialBrandIcon
                  platform={link.key}
                  className="h-7 w-7 shrink-0 min-[390px]:h-6 min-[390px]:w-6"
                />
                <span className="hidden min-[390px]:inline">{link.handle}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const Heading = headingLevel === 3 ? "h3" : "h2";

  return (
    <div className={className}>
      <Heading className={titleClassName ?? TITLE_CLASS[tone]}>{title}</Heading>
      {description ? (
        <p
          className={cn(
            "mt-1 text-sm leading-6",
            tone === "dark" ? "text-white/75" : "text-muted-foreground"
          )}
        >
          {description}
        </p>
      ) : null}
      {/* The width cap sits on a wrapper: on the grid itself it would make
          auto-fit size two tracks for min-content and widen narrow columns. */}
      <div className="mt-2 max-w-[22rem]">
        <ul className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-x-6">
          {socialLinks.map((link) => (
            <li key={link.key} className="min-w-0">
              <a
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(
                  "inline-flex min-h-11 max-w-full items-center gap-2.5 rounded-md py-1 text-sm font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2",
                  LINK_CLASS[tone]
                )}
              >
                <SocialBrandIcon platform={link.key} className="h-6 w-6 shrink-0" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{link.handle}</span>{" "}
                <span className="sr-only">{`on ${link.label} (opens in a new tab)`}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
