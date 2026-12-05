import { SocialBrandIcon } from "@/components/icons/social-brand-icons";
import { getOfficialSocialLinks, type OfficialSocialLinkConfig } from "@/lib/official-social-links";
import { cn } from "@/lib/utils";

interface OfficialSocialLinksProps {
  links: OfficialSocialLinkConfig;
  title?: string;
  /** `dark` on the dark-green footer, `light` on a normal card. */
  tone?: "dark" | "light";
  /** The heading level that fits the surrounding page outline. */
  headingLevel?: 2 | 3;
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
  className,
  titleClassName,
}: OfficialSocialLinksProps) {
  const socialLinks = getOfficialSocialLinks(links);

  if (socialLinks.length === 0) {
    return null;
  }

  const Heading = headingLevel === 3 ? "h3" : "h2";

  return (
    <div className={className}>
      <Heading className={titleClassName ?? TITLE_CLASS[tone]}>{title}</Heading>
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
