/** Interpret form dates in SAST, independently of the browser's timezone. */
export function eventTimeToIso(value: string, endOfDay = false): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/Z$|[+-]\d\d:\d\d$/.test(trimmed)) {
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
  }
  const clean = trimmed.endsWith("T") ? trimmed.slice(0, -1) : trimmed;
  const local = clean.includes("T") ? clean : `${clean}T${endOfDay ? "23:59" : "00:00"}`;
  const parsed = new Date(`${local.length === 16 ? `${local}:00` : local}+02:00`);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
}

export function eventTimeForInput(value: string): string {
  if (!value || !/Z$|[+-]\d\d:\d\d$/.test(value)) return value;
  return new Date(new Date(value).getTime() + 2 * 60 * 60 * 1000).toISOString().slice(0, 16);
}
