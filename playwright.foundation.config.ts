import { defineConfig, devices } from "@playwright/test";
import { E2E_FIXTURE, assertLocalFoundationTarget } from "./scripts/lib/foundation-e2e-target.mjs";
import { installWebKitFakeCamera } from "./e2e/support/webkit-fake-camera";

// Browser tests for the restored website in foundation mode against the
// private local test copy (M0.7): a throwaway Supabase stack on 127.0.0.1
// whose database is built only from database/foundation/. The web server
// command starts (or reuses) the stack, proves the schema, seeds the test
// people and posts, builds the website and serves it on 127.0.0.1:3110.
//
//   pnpm exec playwright test --config=playwright.foundation.config.ts --project=chromium
//   (projects: chromium, mobile-chrome, mobile-safari; WebKit needs
//   `pnpm exec playwright install --with-deps webkit` once)
//   node --import tsx scripts/foundation-e2e.mjs down     # delete the copy afterwards
//
// Refuse to run at all if anything in this environment names a database that
// is not the local copy (hosted Supabase, another host, a production ref).
assertLocalFoundationTarget({
  apiUrl: `http://127.0.0.1:${E2E_FIXTURE.apiPort}`,
  env: Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /SUPABASE_URL$|PROJECT_REF$|^ENVIRONMENT$/i.test(key)
    )
  ),
});

const baseURL = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;

// Which specs run on which project. chromium runs every spec. The phone
// projects (mobile-chrome, mobile-safari) run only the specs whose result can
// depend on the device: layout, viewport, touch and tap, the mobile menu,
// media and video behaviour, the camera, and specs that branch on isMobile or
// the project name. A flow spec (sign-in, checkout, posting, staff screens)
// and a spec that opens no browser at all check the same thing on any device,
// so they run once, in chromium. When unsure, a spec goes on this list.
// scripts/e2e-project-specs.test.mjs fails when a spec runs on no project, or
// when a spec that opens no browser runs on more than one.
const PHONE_SPECS = [
  "a11y.spec.ts",
  "business-contact.spec.ts",
  "fixture-smoke.spec.ts",
  "media-fit-cards.spec.ts",
  "one-main-button.spec.ts",
  "post-first-screen.spec.ts",
  "public-forms.spec.ts",
  "public-pages.spec.ts",
  "showroom-behaviour.spec.ts",
  "true-counters.spec.ts",
  "verification-camera.spec.ts",
  "video-card-autoplay.spec.ts",
  "video-mode.spec.ts",
  "video-playback.spec.ts",
  "video-singleton-playback.spec.ts",
  "webkit-fake-camera.spec.ts",
];

// WebKit has no fake camera flags: every WebKit context (the mobile-safari
// project) gets a test-only camera picture instead (e2e/support/webkit-fake-camera.ts).
installWebKitFakeCamera();

export default defineConfig({
  testDir: "./e2e/foundation",
  // The picture checks run only inside the pinned Playwright image
  // (scripts/foundation-visual.mjs, playwright.visual.config.ts).
  // launch-config.spec.ts needs the launch-configuration build and runs only
  // in playwright.launch-config.config.ts, as does owner-pictures.spec.ts
  // (pictures for the owner, kept in that lane's artifact).
  testIgnore: ["visual-regression.spec.ts", "launch-config.spec.ts", "owner-pictures.spec.ts"],
  globalSetup: "./e2e/foundation/global.setup.ts",
  outputDir: "test-results/foundation",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  // The skip guard fails a CI run on any skip that is not a documented
  // platform skip (e2e/support/skip-policy.ts). PLAYWRIGHT_JSON_REPORT adds a
  // JSON report (the CI job summarises it with scripts/e2e-foundation-summary.mjs).
  reporter: [
    ["list"],
    ...(process.env.CI
      ? [["html", { open: "never", outputFolder: "playwright-report/foundation" }] as const]
      : []),
    ["./e2e/support/skip-guard-reporter.ts"],
    ...(process.env.PLAYWRIGHT_JSON_REPORT
      ? [["json", { outputFile: process.env.PLAYWRIGHT_JSON_REPORT }] as const]
      : []),
  ],
  // PLAYWRIGHT_GLOBAL_TIMEOUT_MS stops the whole run in time for the reporters
  // to write their results, so a slow run is recorded as timed out, not cut
  // off by the CI step limit with nothing written. Unset or 0: no limit.
  globalTimeout: Number(process.env.PLAYWRIGHT_GLOBAL_TIMEOUT_MS || 0),
  timeout: 60_000,
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    navigationTimeout: 45_000,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile-chrome", use: { ...devices["Pixel 7"] }, testMatch: PHONE_SPECS },
    // iPhone Safari (WebKit), the same specs as mobile-chrome. Advisory: CI runs it
    // only in its own workflow, "E2E WebKit (advisory)" (e2e-webkit.yml), which
    // no required check depends on. Its camera is the test card from
    // installWebKitFakeCamera() above.
    { name: "mobile-safari", use: { ...devices["iPhone 15"] }, testMatch: PHONE_SPECS },
  ],
  webServer: {
    command: "node --import tsx scripts/foundation-e2e.mjs serve",
    url: `${baseURL}/api/health`,
    // Always this copy's own server: an existing one on the port cannot prove its build.
    reuseExistingServer: false,
    timeout: Number(process.env.PLAYWRIGHT_WEB_SERVER_TIMEOUT_MS || 1_200_000),
    stdout: "pipe",
    stderr: "pipe",
  },
});
