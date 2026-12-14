import "server-only";
import { readFoundationPostingTerms } from "@/lib/foundation/posting-terms";
import { foundationServerPublicApi } from "@/lib/foundation/server-public";
import { assertPublishedPostingTerms, getPublishedPostingTerms } from "./published-posting-terms";

export async function readCurrentPublishedPostingTerms() {
  const policy = await readFoundationPostingTerms(foundationServerPublicApi());
  if (!policy) return null;
  assertPublishedPostingTerms(policy);
  return getPublishedPostingTerms(policy.version);
}
