/**
 * Marks a request a staff page makes by itself (a background check, a photo
 * loading on its own), so that a refusal never moves the person to the
 * two-step page: the page shows what it needs instead. The mark stays in this
 * browser and changes nothing about the answer: fetch ignores it, and the
 * server never sees it. Spreading the options keeps it.
 */
const UNASKED = Symbol("unasked");

export const unaskedRequest = { [UNASKED]: true } as RequestInit;

export function isUnaskedRequest(init?: RequestInit): boolean {
  return Boolean(init && UNASKED in init);
}
