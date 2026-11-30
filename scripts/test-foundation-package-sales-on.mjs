#!/usr/bin/env node
// Behaviour checks for 20261130180449_package_sales_on.sql: the packages sales
// switch (private.slot_package_sales) is turned on with its reason and time,
// and nothing else changes.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, runs the update's read-only preflight, checks its refusals, applies it
// (twice: the second changes nothing) and applies any later updates at the end.
//
//   node --import tsx scripts/test-foundation-package-sales-on.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  applyStepsBefore,
  assertReadOnlyPreflight,
  openUpdateCheck,
} from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";

const UPDATE = "20261130180449_package_sales_on.sql";
const PREFLIGHT = readFileSync(
  `database/foundation/preflight/${UPDATE.replace(/\.sql$/, ".check.sql")}`,
  "utf8"
);

const {
  started,
  database,
  check,
  current,
  passed: checks,
  q,
  json,
  fails,
  fingerprint,
  preflightRows: preflight,
} = await openUpdateCheck(PREFLIGHT);
try {
  const { steps, index, step } = applyStepsBefore(database, UPDATE);
  const sales = () =>
    json(`select to_jsonb(s) - 'singleton' from private.slot_package_sales s where s.singleton;`);

  await check("before the update: the switch is off and the preflight says so", () => {
    assert.equal(sales().on_sale, false);
    assert.equal(q("select internal.slot_packages_on_sale();"), "f");
    const rows = preflight();
    assert.deepEqual(
      rows.map((r) => r[0]),
      ["summary"],
      JSON.stringify(rows)
    );
    assert.match(
      rows[0][1],
      /^package sales: update not applied \(off\); last changed: \d{4}-\d\d-\d\d \d\d:\d\d UTC; reason: .+; posting terms: posting-v\d+; packages: 0; package payments: 0$/
    );
    assertReadOnlyPreflight(database, PREFLIGHT);
  });
  await check("refused without the switch row or under terms without the package rules", () => {
    const before = fingerprint();
    const row = sales();
    q("delete from private.slot_package_sales;");
    assert.deepEqual(
      preflight().map((r) => r[0]),
      ["summary", "problem"]
    );
    assert.match(fails(step.sql, "55000"), /the switch row is missing/);
    q(
      `insert into private.slot_package_sales(singleton,on_sale,changed_at,reason) values(true,false,'${row.changed_at}','${row.reason.replaceAll("'", "''")}');`
    );
    const terms = q("select version from private.posting_terms_current where singleton;");
    q("update private.posting_terms_current set version='posting-v5' where singleton;");
    assert.match(preflight().at(-1)[1], /do not state the package rules/);
    assert.match(fails(step.sql, "55000"), /current posting terms are posting-v5/);
    q(`update private.posting_terms_current set version='${terms}' where singleton;`);
    assert.deepEqual(sales(), row);
    assert.equal(fingerprint(), before);
  });

  // ------------------------------------------------------------- apply
  const before = fingerprint();
  applySteps(database, [step]);
  await check("the switch is on, with its reason and time; nothing else changes", () => {
    // No function, grant, column or other structure changes.
    assert.equal(fingerprint(), before);
    const on = sales();
    assert.equal(on.on_sale, true);
    assert.match(
      on.reason,
      /^Owner decision Q10, 28 November 2026: Multi-listing packages on sale now/
    );
    assert.equal(q("select internal.slot_packages_on_sale();"), "t");
    assert.match(preflight()[0][1], /^package sales: already applied \(on sale\); /);
    assert.equal(preflight().length, 1);
    // Applying it again keeps the first time and reason.
    applySteps(database, [step]);
    assert.deepEqual(sales(), on);
  });

  // ----------------------------------------------------- later updates
  const later = steps.slice(index + 1);
  if (later.length) {
    applySteps(database, later);
    await check("later updates keep packages on sale", () => {
      assert.equal(q("select internal.slot_packages_on_sale();"), "t");
    });
  }
} catch (error) {
  console.error(`FAIL ${current()}`);
  throw error;
} finally {
  database.stop();
}
console.log(
  `Package sales checks passed: ${checks.length} in ${Math.round((Date.now() - started) / 1000)} s.`
);
