import { safeExternalHref } from "@/lib/utils/sanitize-html";

/** Web addresses in free text: https://…, http://… or www.… */
const URL_IN_TEXT = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
/** Punctuation that ends a sentence, not the address. */
const TRAILING = /[.,;:!?)\]]+$/;

/**
 * Free text with each web address as a link, so a moderator can open and
 * check it. Links open in a new tab and pass no referrer; anything that is not
 * http(s) stays plain text.
 */
export function LinkedText({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const start = match.index ?? 0;
    const raw = match[0];
    const url = raw.replace(TRAILING, "");
    const href = safeExternalHref(url);
    if (start > last) parts.push(text.slice(last, start));
    parts.push(
      href === "#" ? (
        url
      ) : (
        <a
          key={start}
          href={href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="break-all text-link underline underline-offset-2"
        >
          {url}
        </a>
      )
    );
    last = start + url.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}
