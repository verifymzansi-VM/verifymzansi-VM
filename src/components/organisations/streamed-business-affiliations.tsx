import { Suspense } from "react";
import { BusinessAffiliationsSection } from "./business-affiliations-section";
import type { PublicAffiliation } from "@/lib/organisations/affiliations";

async function AffiliationsResolved({ promise }: { promise: Promise<PublicAffiliation[]> }) {
  const affiliations = await promise;
  return <BusinessAffiliationsSection affiliations={affiliations} />;
}

/**
 * Streams organisation affiliations below the fold without blocking initial
 * detail-page HTML. Uses an empty fallback because most posts carry no tags
 * and `BusinessAffiliationsSection` renders `null` when empty.
 */
export function StreamedBusinessAffiliations({
  promise,
}: {
  promise: Promise<PublicAffiliation[]>;
}) {
  return (
    <Suspense fallback={null}>
      <AffiliationsResolved promise={promise} />
    </Suspense>
  );
}
