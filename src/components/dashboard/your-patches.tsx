import Link from "next/link";

import { TrustPatch } from "@/components/trust/trust-patch";
import { TRUST_PATCH_COPY, type TrustPatchKind } from "@/components/trust/trust-patch-copy";
import { readMyBusinessChecks } from "@/lib/foundation/business-seen";
import { listRestoredOwnerPosts } from "@/lib/foundation/restored-owner-posts";
import { readFoundationServerSession } from "@/lib/foundation/server-session";

/** Businesses checked for the row; owners rarely have more. */
const MAX_BUSINESSES = 10;
const KINDS: TrustPatchKind[] = ["id", "cipc", "seen"];

/**
 * "Your patches" for business owners: earned patches in full colour, the
 * others greyed with a link to get them. Reads the owner's businesses and the
 * same checks the verification page shows; renders nothing if they fail.
 */
export async function YourPatches({ idReviewed }: { idReviewed: boolean }) {
  let businessIds: string[];
  const earned = new Set<TrustPatchKind>(idReviewed ? ["id"] : []);
  try {
    const { api } = await readFoundationServerSession();
    const businesses = await listRestoredOwnerPosts(api, "business");
    businessIds = businesses
      .filter(
        (business) =>
          !business.deletes_at && !["draft", "rejected", "archived"].includes(business.status)
      )
      .slice(0, MAX_BUSINESSES)
      .map((business) => business.id);
    if (!businessIds.length) return null;
    const checks = await Promise.all(businessIds.map((id) => readMyBusinessChecks(api, id)));
    for (const { stickers } of checks) {
      if (stickers.idReviewed) earned.add("id");
      if (stickers.cipc) earned.add("cipc");
      if (stickers.seen) earned.add("seen");
    }
  } catch {
    return null;
  }

  const applyHref =
    businessIds.length === 1
      ? `/dashboard/businesses/${businessIds[0]}/verification`
      : "/dashboard/listings?area=MZANSI_BUSINESS";

  return (
    <section aria-labelledby="your-patches-title" className="surface-card p-5">
      <h2 id="your-patches-title" className="font-display text-lg font-semibold">
        Your patches
      </h2>
      <ul className="mt-4 flex flex-wrap gap-x-8 gap-y-4">
        {KINDS.map((kind) => {
          const has = earned.has(kind);
          return (
            <li key={kind} className="flex items-center gap-3">
              {has ? (
                <TrustPatch kind={kind} size="md" />
              ) : (
                // Greyed artwork only; the words below stay full contrast.
                <span className="opacity-50 grayscale">
                  <TrustPatch kind={kind} size="md" interactive={false} />
                </span>
              )}
              <span className="text-sm">
                <span className="block font-semibold text-foreground">
                  {TRUST_PATCH_COPY[kind].name}
                </span>
                {has ? (
                  <span className="text-muted-foreground">Earned</span>
                ) : (
                  <Link
                    href={kind === "id" ? "/verification" : applyHref}
                    prefetch={false}
                    aria-label={`Get it: ${TRUST_PATCH_COPY[kind].name} patch`}
                    className="font-semibold text-link underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Get it
                  </Link>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
