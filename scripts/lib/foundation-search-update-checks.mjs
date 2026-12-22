// Shared steps of the behaviour checks for updates that replace only
// internal.search_posts(jsonb): the preflight, refusals, rollback and grants,
// and proof that every other search answers as before.
import assert from "node:assert/strict";
import { executeGrants, sqlJsonb } from "./foundation-sql-checks.mjs";
import { applySteps } from "./foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./foundation-staff-payment-world.mjs";

const SIGNATURE = "internal.search_posts(jsonb)";
// A relevance score includes how long ago a post was published, so it moves
// between two calls; compare everything else, order included.
const withoutScores = (answers) =>
  JSON.parse(JSON.stringify(answers), (key, value) => (key === "score" ? undefined : value));

/**
 * Runs `body` around one search update. `reviewed` and `updated` are the md5 of
 * the function body before and after it; `preflight` holds the label and the
 * two summary patterns. The body creates its posts, then calls
 * `applyUpdate({ unchanged, refused })`: searches that must answer the same
 * afterwards, and one the database refuses until the update is applied.
 */
export async function runSearchUpdateCheck(
  { update, label, title, reviewed, updated, preflight },
  body
) {
  await runTwoAdminUpdateCheck(
    { update, label, title },
    async ({ database, check, kit, world }) => {
      const { json, fails, asRole, steps, index } = kit;
      const anon = (sql) => asRole("anon", sql);
      const search = (request) =>
        json(anon(`select api.search_posts(${sqlJsonb({ limit: 20, ...request })});`));
      const refused = (request, pattern) =>
        fails(anon(`select api.search_posts(${sqlJsonb(request)});`), "22023", pattern);
      let sameAsBefore;

      await check("before the update: the reviewed search body", () => {
        assert.equal(functionBodyMd5(kit, SIGNATURE), reviewed);
      });
      await checkPreflightBeforeApply(kit, database, check, {
        label: preflight.label,
        signatures: [SIGNATURE],
        notApplied: preflight.notApplied,
        rows: 2,
      });

      const applyUpdate = async ({ unchanged, refused: [request, pattern] }) => {
        const before = withoutScores(unchanged.map(search));
        sameAsBefore = () => assert.deepEqual(withoutScores(unchanged.map(search)), before);
        await check("before the update: the new filter is refused", () =>
          refused(request, pattern)
        );
        await applyAndProveRollback(kit, database, check, preflight);
        await check("the update's body, and visitor grants unchanged", () => {
          assert.equal(functionBodyMd5(kit, SIGNATURE), updated);
          assert.deepEqual(executeGrants(json, [SIGNATURE])[SIGNATURE], {
            anon: true,
            authenticated: true,
            service_role: false,
          });
        });
      };
      await body({ check, kit, world, anon, search, refused, applyUpdate });

      await check("every other search answers as before", () => sameAsBefore());
      await check("preflight after the update: applied", () => {
        const [summary, ...problems] = kit.preflight();
        assert.deepEqual(problems, []);
        assert.match(summary[1], preflight.applied);
      });
      applySteps(database, steps.slice(index + 1));
    }
  );
}
