import { normalizeUserEnteredUrl } from "@/lib/utils/external-url";

/**
 * Strip all HTML from user-supplied text by escaping dangerous characters.
 *
 * Unlike a naive `/<[^>]*>/g` regex strip, this escapes HTML entities so
 * entity-encoded payloads (`&#60;script&#62;`) and attribute-injection
 * vectors (`onload="alert(1)"`) are rendered inert when the stored value
 * is later displayed — regardless of rendering context.
 */
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

/**
 * Sanitize a user-supplied message for safe storage.
 *
 * 1. Strips all HTML tags (defence-in-depth).
 * 2. Escapes remaining HTML entities.
 * 3. Trims leading/trailing whitespace.
 */
export function sanitizeUserMessage(input: string): string {
  const stripped = input.replace(/<[^>]*>/g, "");
  return escapeHtml(stripped).trim();
}

/**
 * Return a safe href for user-supplied external URLs.
 *
 * Only allows `http:` and `https:` protocols.  Any other scheme
 * (e.g. `javascript:`, `data:`, `vbscript:`) is replaced with `"#"`,
 * preventing XSS via `<a href={userInput}>`. Quotes and angle brackets are
 * percent-encoded, as a browser would send them, so the link means the same.
 */
export function safeExternalHref(url: string): string {
  // Owners type "www.site.co.za" or paste "Website:https://…"; link what they meant.
  const href = normalizeUserEnteredUrl(url);
  try {
    const parsed = new URL(href);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return href.replace(/[<>"']/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    }
    return "#";
  } catch {
    // Relative paths or garbage — disallow
    return "#";
  }
}

/**
 * Serialize JSON-LD safely for embedding inside `<script type="application/ld+json">`.
 * Escapes `<`, `>`, `&`, and Unicode line/paragraph separators so user-supplied
 * strings cannot trigger HTML5 script-data escaped/double-escaped state transitions
 * (e.g. `<!--<script>` or `</script>`).
 */
export function safeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
