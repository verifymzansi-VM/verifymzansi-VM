"use client";
import type { MarketplaceArea } from "@/types/enums";
import { postingAllowanceSchema, type PostingAllowance } from "./posting-allowance";
import { parseFoundationBillingCatalogue } from "./billing-catalogue";

type Allowance = PostingAllowance & {
  catalogue: ReturnType<typeof parseFoundationBillingCatalogue>;
};

/** Reads still running, per account and area. Nothing is kept once one settles. */
const inFlight = new Map<string, Promise<Allowance>>();

/** A dropped connection is not a sign-out: only a real answer is. */
function accountError(error: { name?: string } | null): Error {
  return new Error(error?.name === "AuthRetryableFetchError" ? "failed" : "not_authenticated");
}

async function getAuth() {
  const { getRestoredFoundationBrowserClient } =
    await import("@/lib/foundation/restored-browser-client");
  return getRestoredFoundationBrowserClient().auth;
}

async function readAllowance(accountId: string, area: MarketplaceArea): Promise<Allowance> {
  const response = await fetch(`/api/billing/allowance?area=${encodeURIComponent(area)}`, {
    cache: "no-store",
    credentials: "same-origin",
  });
  if (response.status === 401) throw new Error("not_authenticated");
  if (!response.ok) throw new Error("failed");
  const body = await response.json();
  const result = postingAllowanceSchema.parse(body.posting);
  const catalogue = parseFoundationBillingCatalogue(body.catalogue);
  const after = await (await getAuth()).getUser();
  if (after.error) throw accountError(after.error);
  if (after.data.user?.id !== accountId || result.account_id !== accountId)
    throw new Error("not_authenticated");
  return { ...result, catalogue };
}

/** Every request is self-only and uncached across accounts. Check the identity
 * again after the read before allowing this response to update a form. The form
 * and its plan check ask at the same time, so a read already running for this
 * account and area is shared. */
export async function fetchPostingAllowance(area: MarketplaceArea): Promise<Allowance> {
  const before = await (await getAuth()).getUser();
  if (before.error || !before.data.user) throw accountError(before.error);
  const accountId = before.data.user.id;
  const key = `${accountId}:${area}`;
  const running = inFlight.get(key);
  if (running) return running;
  const read = readAllowance(accountId, area).finally(() => inFlight.delete(key));
  inFlight.set(key, read);
  return read;
}
