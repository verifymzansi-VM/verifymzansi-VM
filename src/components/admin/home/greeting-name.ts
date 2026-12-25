/** "THANDI" or "thandi" -> "Thandi"; a name in mixed case is left as typed. */
function tidyCase(name: string): string {
  if (name !== name.toUpperCase() && name !== name.toLowerCase()) return name;
  return name.toLowerCase().replace(/(^|[-'\u2019])(\p{L})/gu, (match) => match.toUpperCase());
}

/** The first name to greet: the first of `names` that is filled in. Display only. */
export function greetingName(names: readonly unknown[]): string | null {
  for (const name of names) {
    const first = typeof name === "string" ? name.trim().split(/\s+/)[0] : "";
    if (first) return tidyCase(first);
  }
  return null;
}
