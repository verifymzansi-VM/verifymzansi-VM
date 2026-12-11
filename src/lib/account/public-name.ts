/**
 * Surname prefixes that belong with the surname ("du Plessis", "van der
 * Merwe"), so they stay in the public name. The same list is in
 * internal.profile_public_name (database/foundation).
 */
const SURNAME_PREFIXES = new Set([
  "van",
  "der",
  "den",
  "de",
  "du",
  "le",
  "la",
  "von",
  "da",
  "di",
  "dos",
  "das",
  "del",
  "ter",
  "ten",
  "te",
]);

/**
 * How a person's name appears publicly: first initial and surname, the formal
 * South African style ("T. Dlamini", "R. du Plessis"). Middle names are left
 * out, and a single name shows as it is. The database builds names the same
 * way (internal.profile_public_name), so a name it already shortened stays the
 * same here; a stored "Thando D." (surname given only as an initial) keeps
 * that older form.
 */
export function publicPersonName(name: string | null | undefined): string | null {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0];
  const last = parts[parts.length - 1];
  const first = Array.from(parts[0])[0]?.toLocaleUpperCase("en-ZA") ?? "";
  if (/^\p{L}\.?$/u.test(last)) {
    return `${parts[0]} ${last.slice(0, 1).toLocaleUpperCase("en-ZA")}.`;
  }
  let start = parts.length - 1;
  while (start > 1 && SURNAME_PREFIXES.has(parts[start - 1].toLowerCase())) start -= 1;
  return `${first}. ${parts.slice(start).join(" ")}`;
}

/** A copy of an account profile row with its display name made public-safe. */
export function withPublicName<T extends { display_name?: string | null }>(row: T): T;
export function withPublicName<T extends { display_name?: string | null }>(row: T | null): T | null;
export function withPublicName<T extends { display_name?: string | null }>(
  row: T | null
): T | null {
  return row ? { ...row, display_name: publicPersonName(row.display_name) } : row;
}
