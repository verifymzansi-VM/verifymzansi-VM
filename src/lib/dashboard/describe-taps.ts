/** Each post's taps by type, in the words the post's buttons use. */
const TAP_LABELS: ReadonlyArray<[keyof PostTaps, string, string]> = [
  ["whatsapp", "WhatsApp tap", "WhatsApp taps"],
  ["phone", "call", "calls"],
  ["website", "website visit", "website visits"],
  ["booking", "booking tap", "booking taps"],
  ["tickets", "ticket tap", "ticket taps"],
  ["directions", "directions tap", "directions taps"],
  ["order", "order tap", "order taps"],
  ["app", "app tap", "app taps"],
  ["social", "social page visit", "social page visits"],
];

export type PostTaps = {
  whatsapp: number;
  phone: number;
  website: number;
  directions: number;
  booking: number;
  tickets: number;
  /** Absent before database update 20261214213000_more_tap_types. */
  order?: number;
  app?: number;
  social?: number;
};

/** "42 WhatsApp taps, 9 website visits": only the kinds that happened. */
export function describeTaps(taps: PostTaps | null): string | null {
  if (!taps) return null;
  const parts = TAP_LABELS.flatMap(([key, one, many]) => {
    const count = taps[key] ?? 0;
    return count > 0 ? [`${count.toLocaleString("en-ZA")} ${count === 1 ? one : many}`] : [];
  });
  return parts.length > 0 ? parts.join(", ") : null;
}
