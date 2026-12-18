// Exercise only the isolated PostgreSQL replay. The full access matrix covers callers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyStepsBefore, openUpdateCheck } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";

const name = "20261218161908_align_helper_permissions";
const preflight = readFileSync(`database/foundation/preflight/${name}.check.sql`, "utf8");
const rollback = readFileSync(`database/foundation/rollback/${name}.down.sql`, "utf8");
const { database, preflightRows, fingerprint, q } = await openUpdateCheck(preflight);
try {
  const { step } = applyStepsBefore(database, name + ".sql");
  const grants = () => preflightRows().map((row) => row[1]);
  const before = fingerprint();
  assert.deepEqual(grants(), ["t", "t", "t", "t"]);
  applySteps(database, [step]);
  const after = fingerprint();
  assert.deepEqual(grants(), ["f", "f", "f", "f"]);
  assert.equal(
    q(
      "select has_function_privilege('authenticated','internal.can_receive_owner_topic(text)','execute')"
    ),
    "t"
  );
  q(rollback);
  assert.equal(fingerprint(), before);
  applySteps(database, [step]);
  assert.equal(fingerprint(), after);
  console.log("PASS helper grants, Realtime access, rollback and reapplication");
} finally {
  database.stop();
}
