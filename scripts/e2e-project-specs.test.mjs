// Which e2e/foundation specs run on which project of
// playwright.foundation.config.ts (phone projects skip DESKTOP_ONLY_SPECS).
// Reads the real assignment from `playwright test --list` and fails when a
// spec runs on no project, or a spec that opens no browser on more than one.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SPEC_DIR = "e2e/foundation";

/** Specs this config ignores because another config runs them. */
const OTHER_CONFIG = {
  "visual-regression.spec.ts": "playwright.visual.config.ts",
  "launch-config.spec.ts": "playwright.launch-config.config.ts",
  "owner-pictures.spec.ts": "playwright.launch-config.config.ts",
};

/** Specs that open no browser (only `request` or none): they run once. */
const BROWSER_FREE = [
  "legacy-client-log.spec.ts",
  "one-sign-in-check.spec.ts",
  "payment-alerts.spec.ts",
  "public-api-guards.spec.ts",
  "screen-data-contracts.spec.ts",
];

/** spec file -> project names, from Playwright's own listing. */
function listProjects() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/SUPABASE_URL$|PROJECT_REF$|^ENVIRONMENT$/i.test(key)
    )
  );
  const result = spawnSync(
    process.execPath,
    [
      path.join(root, "node_modules/@playwright/test/cli.js"),
      "test",
      "--config=playwright.foundation.config.ts",
      "--list",
      "--reporter=json",
    ],
    { cwd: root, env, encoding: "utf8", windowsHide: true, maxBuffer: 64e6 }
  );
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout.slice(result.stdout.indexOf("{")));
  assert.deepEqual(report.errors, []);
  const projects = new Map();
  const walk = (suite) => {
    for (const spec of suite.specs ?? [])
      for (const run of spec.tests) {
        const file = path.basename(spec.file);
        projects.set(file, new Set([...(projects.get(file) ?? []), run.projectName]));
      }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites) walk(suite);
  return projects;
}

const listed = listProjects();

test("every spec runs on at least one project, or belongs to another config", () => {
  const specs = readdirSync(path.join(root, SPEC_DIR)).filter((file) => file.endsWith(".spec.ts"));
  assert.ok(specs.length > 30, `${specs.length} specs`);
  for (const file of specs) {
    if (OTHER_CONFIG[file]) assert.ok(!listed.has(file), `${file}: ${OTHER_CONFIG[file]} runs it`);
    else assert.ok(listed.get(file)?.size > 0, `${file} runs on no project`);
  }
});

test("the specs that open no browser run in exactly one project", () => {
  for (const file of BROWSER_FREE) {
    assert.equal(listed.get(file)?.size, 1, file);
    const text = readFileSync(path.join(root, SPEC_DIR, file), "utf8");
    assert.doesNotMatch(text, /async \(\{[^}]*\b(page|context|browser)\b/, file);
  }
});
