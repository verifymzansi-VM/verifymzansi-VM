import { formatZARShort } from "@/lib/utils/format";

/**
 * Price line for a listing, written the same way on cards, in the showroom,
 * on home rails, on the post page and in the immersive viewer. An amount is
 * "R1 450" (`formatZARShort`); a free item says "Free"; a job with no
 * disclosed salary is never shown as R0, and a missing price is "on request".
 */
export function describeListingPrice(listing: {
  category: string | null;
  price_cents: number | null;
  price_mode?: string | null;
}):
  | { kind: "amount"; cents: number; label: string }
  | { kind: "free"; label: string }
  | { kind: "none"; label: string } {
  const isJob = listing.category === "jobs_services";
  if (listing.price_cents != null && listing.price_cents > 0) {
    return {
      kind: "amount",
      cents: listing.price_cents,
      label: formatZARShort(listing.price_cents),
    };
  }
  if (listing.price_mode === "free" && !isJob) return { kind: "free", label: "Free" };
  return { kind: "none", label: isJob ? "Salary not provided" : "Price on request" };
}

/** "Negotiable" goes with an amount or "Price on request", never with Free or a job. */
export function isListingPriceNegotiable(
  listing: { category: string | null; price_negotiable?: boolean | null },
  price: ReturnType<typeof describeListingPrice>
): boolean {
  return (
    Boolean(listing.price_negotiable) &&
    price.kind !== "free" &&
    listing.category !== "jobs_services"
  );
}
