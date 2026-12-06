/**
 * Facts the database defines once (checklist item 55): the prices on sale and
 * the staff powers, generated from the replay of database/foundation into
 * database/foundation/current/facts.json by `pnpm db:foundation:snapshot`.
 * CI regenerates that file and fails when it is out of date, and
 * `facts.test.ts` fails when a website copy differs from it.
 */
import facts from "../../../database/foundation/current/facts.json";

export const DATABASE_FACTS = facts;

/** The price of a plan on sale (`private.plan_versions.plan_code`), in cents. */
export function factPriceCents(code: string): number {
  const plan = facts.planVersions.find((row) => row.code === code);
  if (!plan) throw new Error(`No price on sale for ${code} in facts.json`);
  return plan.priceCents;
}
