// Which e2e/foundation specs run on which project of
// playwright.foundation.config.ts. chromium runs every spec; the phone
// projects (mobile-chrome, mobile-safari) run only the specs that can depend
// on the device (PHONE_SPECS in the config). These tests read the real project
// assignment from `playwright test --list` and fail when a spec runs on no
// project at all, when a spec that opens no browser runs on more than one,
// or when a spec that touches device behaviour leaves the phones unreviewed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SPEC_DIR = "e2e/foundation";
const CONFIG = "playwright.foundation.config.ts";
const PHONES = ["mobile-chrome", "mobile-safari"];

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

/** Specs that name device behaviour but were reviewed as desktop-only:
 * they already skipped every test on phones, or set their own viewport. */
const DESKTOP_ONLY_REVIEWED = {
  "capture-handoff.spec.ts": "skips phones; drives its own phone context from desktop chromium",
  "identity-check-document-load.spec.ts": "sets its own 1280 px desktop viewport",
  "immersive-viewer.spec.ts": "the viewer is desktop-only; skipped on phones",
  "staff-lost-days.spec.ts": "sets its own widths, only to save pictures for the owner",
};
/** What makes a spec device-dependent at a glance. */
const DEVICE_WORDS =
  /\bisMobile\b|\bhasTouch\b|touchscreen|\.tap\(|mobile-chrome|mobile-safari|setViewportSize|\bviewport\s*:/;

const specsOnDisk = readdirSync(path.join(root, SPEC_DIR))
  .filter((file) => file.endsWith(".spec.ts"))
  .sort();

/** spec file -> sorted project names, from Playwright's own listing. */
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
      `--config=${CONFIG}`,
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
        if (!projects.has(file)) projects.set(file, new Set());
        projects.get(file).add(run.projectName);
      }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites) walk(suite);
  return new Map([...projects].map(([file, names]) => [file, [...names].sort()]));
}

const listed = listProjects();
const read = (file) => readFileSync(path.join(root, SPEC_DIR, file), "utf8");

test("every spec runs on at least one project; the rest belong to another config", () => {
  assert.ok(specsOnDisk.length > 30, `${specsOnDisk.length} specs`);
  for (const file of specsOnDisk) {
    if (OTHER_CONFIG[file]) {
      assert.ok(!listed.has(file), `${file} runs only in ${OTHER_CONFIG[file]}`);
      assert.match(
        readFileSync(path.join(root, OTHER_CONFIG[file]), "utf8"),
        /testMatch|testIgnore/
      );
      continue;
    }
    assert.ok(listed.get(file)?.length > 0, `${file} runs on no project`);
    // chromium runs every spec: it is the required desktop lane.
    assert.ok(listed.get(file).includes("chromium"), `${file} does not run in chromium`);
  }
});

test("the specs that open no browser run once, in chromium", () => {
  for (const file of BROWSER_FREE) {
    assert.deepEqual(listed.get(file), ["chromium"], file);
    // Still browser-free: no test asks for a page, context or browser.
    assert.doesNotMatch(read(file), /async \(\{[^}]*\b(page|context|browser)\b/, file);
  }
});

test("the phones run the same specs, and every device-dependent spec is on them", () => {
  const onPhone = (phone) => specsOnDisk.filter((file) => listed.get(file)?.includes(phone));
  assert.deepEqual(onPhone("mobile-chrome"), onPhone("mobile-safari"));
  assert.ok(onPhone("mobile-chrome").length > 10);
  for (const file of specsOnDisk) {
    if (OTHER_CONFIG[file] || listed.get(file).length === 1 + PHONES.length) continue;
    if (!DEVICE_WORDS.test(read(file))) continue;
    assert.ok(
      DESKTOP_ONLY_REVIEWED[file],
      `${file} names device behaviour (viewport, touch, isMobile or a phone project): add it to PHONE_SPECS in ${CONFIG}`
    );
  }
  for (const file of Object.keys(DESKTOP_ONLY_REVIEWED))
    assert.deepEqual(listed.get(file), ["chromium"], file);
});
