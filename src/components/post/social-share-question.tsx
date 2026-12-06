"use client";
import { SOCIAL_SHARE_WORDING } from "@/lib/social-share";

/** Each area's colours for the radio buttons and the link (as the terms tick). */
const ACCENTS = {
  green: { box: "accent-brand-green-600", link: "text-link" },
  blue: { box: "accent-brand-blue-600", link: "text-brand-blue-700 dark:text-brand-blue-300" },
  teal: { box: "accent-teal-600", link: "text-teal-700 dark:text-teal-300" },
} as const;

interface SocialShareQuestionProps {
  /** The fieldset's id; the radios (`<id>-yes`, the one a form focuses on an
   * error, and `<id>-no`), help and error ids derive from it. */
  id: string;
  /** The member's answer, or null before they choose (nothing is preselected). */
  value: boolean | null;
  onChange: (granted: boolean) => void;
  error?: string;
  accent?: keyof typeof ACCENTS;
}

/**
 * "Share this post on our social media?" (social media plan, wording 6.3), on
 * the three create forms and in copy mode while the loaded posting terms offer
 * sharing, and repeated by the dashboard control. A radio group with a legend,
 * no default, the help text and a link to the Terms section, and its error
 * linked to the group.
 */
export function SocialShareQuestion({
  id,
  value,
  onChange,
  error,
  accent = "green",
}: SocialShareQuestionProps) {
  const colours = ACCENTS[accent];
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const option = (granted: boolean, label: string) => (
    <label className="flex cursor-pointer items-start gap-3">
      <input
        id={granted ? `${id}-yes` : `${id}-no`}
        type="radio"
        name={id}
        checked={value === granted}
        onChange={() => onChange(granted)}
        className={`mt-1 h-4 w-4 shrink-0 ${colours.box}`}
      />
      <span>{label}</span>
    </label>
  );
  return (
    <fieldset
      id={id}
      aria-describedby={error ? `${helpId} ${errorId}` : helpId}
      aria-invalid={!!error}
      className="rounded-2xl border border-border bg-muted/30 p-4 text-sm leading-6"
    >
      <legend className="float-left mb-2 w-full font-semibold text-foreground">
        {SOCIAL_SHARE_WORDING.legend}
      </legend>
      <p id={helpId} className="clear-left mb-3 text-muted-foreground">
        {SOCIAL_SHARE_WORDING.help}{" "}
        <a
          className={`font-semibold ${colours.link} underline underline-offset-2`}
          href={SOCIAL_SHARE_WORDING.linkHref}
          target="_blank"
          rel="noopener"
        >
          {SOCIAL_SHARE_WORDING.link} (opens in a new tab)
        </a>
      </p>
      <div className="space-y-2">
        {option(true, SOCIAL_SHARE_WORDING.yes)}
        {option(false, SOCIAL_SHARE_WORDING.no)}
      </div>
      {error && (
        <p id={errorId} className="mt-2 text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}
