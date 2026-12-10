import { setNonce } from "get-nonce";

/**
 * Gives `<style>` tags that libraries add at runtime the page's CSP nonce.
 *
 * Production pages allow only nonce-bearing `<style>` elements. The dialogs'
 * scroll lock (react-remove-scroll-bar, through react-style-singleton) adds
 * its rules in a `<style>` tag whose nonce comes from `get-nonce`; without one
 * the browser blocks the rules and the page behind an open dialog still
 * scrolls. The nonce is read from a script the server rendered with it.
 */
export function shareStyleNonce(doc: Document = document): string | null {
  const script = doc.querySelector<HTMLScriptElement>("script[nonce]");
  // Browsers hide the attribute once the page has loaded; the property keeps it.
  const nonce = script?.nonce || script?.getAttribute("nonce") || null;
  if (nonce) setNonce(nonce);
  return nonce;
}
