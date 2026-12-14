/** Each post's taps by type, in the words the post's buttons use. */
const TAP_LABELS: ReadonlyArray<[keyof PostTaps, string, string]> = [
  ["whatsapp", "WhatsApp tap", "WhatsApp taps"],
  ["phone", "call", "calls"],
  ["website", "website visit", "website visits"],
  ["booking", "booking tap", "booking taps"],
  ["tickets", "ticket tap", "ticket taps"],
  ["directions", "directions tap", "directions taps"],
];

export type PostTaps = {
  whatsapp: number;
  phone: number;
  website: number;
  directions: number;
  booking: number;
  tickets: number;
};

/** "42 WhatsApp taps, 9 website visits": only the kinds that happened. */
export function describeTaps(taps: PostTaps | null): string | null {
  if (!taps) return null;
  const parts = TAP_LABELS.filter(([key]) => taps[key] > 0).map(
    ([key, one, many]) => `${taps[key].toLocaleString("en-ZA")} ${taps[key] === 1 ? one : many}`
  );
  return parts.length > 0 ? parts.join(", ") : null;
}

