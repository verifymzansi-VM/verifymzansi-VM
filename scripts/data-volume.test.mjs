// The journey budgets file is well formed, the planning figures turn into the
// expected row counts, and the data-volume test fails a command over its
// budget (fake timings; no database).
//
//   node --test scripts/data-volume.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { budgetProblems, judge, loadBudgets, median, volumeAt } from "./lib/data-volume.mjs";

const budgets = loadBudgets();

test("the journey budgets file is well formed", () => {
  assert.deepEqual(budgetProblems(budgets), []);
  for (const id of [
    "visit-home",
    "browse",
    "open-post",
    "sign-up",
    "post-item",
    "pay-slot",
    "staff-review",
  ])
    assert.ok(
      budgets.journeys.some((journey) => journey.id === id),
      `journey ${id} is listed`
    );
});

test("a malformed budgets file is reported", () => {
  const broken = structuredClone(budgets);
  broken.journeys.push({ ...broken.journeys[0] });
  broken.journeys[1].budgetMs = 5000;
  broken.planningFigures.stages[1].month = 0;
  const problems = budgetProblems(broken);
  assert.ok(problems.some((p) => p.includes("listed twice")));
  assert.ok(problems.some((p) => p.includes("must equal the read benchmark")));
  assert.ok(problems.some((p) => p.includes("months must")));
});

test("the owner's figures at 5x: 150 sign-ups and 750 posts a day at 12 months", () => {
  const v = volumeAt(budgets, 12);
  assert.equal(v.members, 150 * 365);
  assert.equal(v.pendingPosts, 750 * 2);
  // About 30 days of posts at nearly 750 a day are live.
  assert.ok(v.livePosts > 20000 && v.livePosts < 750 * 30, String(v.livePosts));
  assert.equal(volumeAt(budgets, 0).livePosts, 0);
});

test("a command over its journey's budget fails the test", () => {
  const { rows, failures } = judge(
    [
      { journey: "browse", command: "fast", rows: "1", ms: [50, 60, 900] },
      { journey: "browse", command: "slow", rows: "1", ms: [250, 260, 240] },
      { journey: "sign-up", command: "write", rows: "1", ms: [999, 1000, 1001] },
      { journey: "no-such-journey", command: "lost", rows: "1", ms: [1] },
    ],
    budgets
  );
  assert.deepEqual(
    rows.map((row) => [row.command, row.medianMs, row.pass]),
    [
      ["fast", 60, true],
      ["slow", 250, false],
      ["write", 1000, true],
      ["lost", 1, false],
    ]
  );
  assert.deepEqual(
    failures.map((row) => row.command),
    ["slow", "lost"]
  );
  assert.equal(median([4, 1, 3, 2]), 2.5);
});
