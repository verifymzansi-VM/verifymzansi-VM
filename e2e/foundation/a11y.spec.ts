import { expect, test, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { E2E_FIXTURE } from "../../scripts/lib/foundation-e2e-target.mjs";
import { registerKeyboardA11yChecks } from "../support/keyboard-a11y";
import { browserSessionCookies, readTestCopy } from "./support/test-copy";
import { registerVerifiedMember, submitBusiness } from "./support/verified-member";

// axe-core (WCAG 2.1 A/AA) on the public pages of the restored website in
// foundation mode, moved from the stub suite's e2e/a11y.spec.ts (PORTING.md).
// Critical and serious violations fail the test; lesser ones are logged.
// Also moved from there: the posting form's focused field stays clear of the
// sticky Back/Next bar, for a new verified member per run.

const APP_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;

// The site registers its service worker in the browser tests too. Playwright's
// page.route can miss requests from a page that worker controls (WebKit routes
// them past the page), so specs that answer requests in the browser block it,
// as Playwright recommends for request interception.
test.use({ serviceWorkers: "block" });

const publicPages = [
  { name: "homepage", path: "/" },
  { name: "login", path: "/login" },
  { name: "register", path: "/register" },
  { name: "pricing", path: "/pricing" },
  { name: "contact", path: "/contact" },
  { name: "privacy", path: "/privacy" },
  { name: "terms", path: "/terms" },
  { name: "mzansi-market", path: "/mzansi-market" },
  { name: "mzansi-business", path: "/mzansi-business" },
  { name: "tourism-events", path: "/tourism-events" },
  { name: "search", path: "/search" },
];

/** Discovery pages whose redesigned chrome is also checked in dark mode. */
const darkModePages = publicPages.filter((page) =>
  ["homepage", "mzansi-market", "mzansi-business", "tourism-events"].includes(page.name)
);

async function expectNoSeriousViolations(
  page: Page,
  name: string,
  include?: string
): Promise<void> {
  let builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]);
  if (include) builder = builder.include(include);
  const results = await builder.analyze();

  for (const v of results.violations) {
    console.warn(`${name}: [${v.impact}] ${v.id}: ${v.description} (${v.nodes.length} instances)`);
  }

  const criticalViolations = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  // A contrast failure also names the colours axe measured: they show whether
  // the text is too faint or axe read another background in this browser.
  expect(
    criticalViolations.map((v) => ({
      id: v.id,
      targets: v.nodes.map((node) =>
        v.id === "color-contrast" ? [...node.target, contrastData(node.any)] : node.target
      ),
    })),
    `${name} has ${criticalViolations.length} critical/serious a11y violations`
  ).toEqual([]);
}

/** fgColor, bgColor, contrastRatio and font of an axe color-contrast check. */
function contrastData(checks: { id: string; data?: unknown }[]) {
  const data = checks.find((check) => check.id === "color-contrast")?.data as
    Record<string, unknown> | undefined;
  if (!data) return "(no data)";
  return ["fgColor", "bgColor", "contrastRatio", "expectedContrastRatio", "fontSize", "fontWeight"]
    .map((key) => `${key}=${String(data[key])}`)
    .join(" ");
}

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  // Let styles and entrance animations settle before axe reads colours.
  await page.waitForLoadState("networkidle").catch(() => {});
  await revealAndSettle(page);
}

/**
 * Content below the fold fades in once it is scrolled into view
 * (src/components/marketing/reveal.tsx: opacity 0, then a 650 ms transition).
 * axe reads colours as painted, so text caught mid-fade measured as too faint:
 * on the iPhone viewport the pricing cards start below the fold, and WebKit
 * measured their normal text at #e3e3e0 on #f7f7f4 (1.19:1) and muted text at
 * #8e9691 (2.95:1), while the settled colours pass. So scroll through the page
 * once, back to the top, and wait until nothing is hidden for a reveal and no
 * finite animation or transition is still running.
 */
async function revealAndSettle(page: Page) {
  await page.evaluate(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const step = Math.max(200, Math.floor(window.innerHeight / 2));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await frame();
      await frame();
    }
    window.scrollTo(0, 0);
  });
  await expect.poll(() => page.locator(".reveal-hidden").count()).toBe(0);
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            document
              .getAnimations()
              .filter(
                (animation) =>
                  animation.playState === "running" &&
                  animation.effect?.getTiming().iterations !== Infinity
              ).length
        ),
      { timeout: 10_000 }
    )
    .toBe(0);
}

/** Submits the empty form until its errors show: a click before the page
 * hydrated does not run the form's own validation. */
async function submitEmpty(page: Page, submit: Locator) {
  await expect(submit).toBeVisible();
  const alert = page.getByRole("alert").first();
  await expect(async () => {
    await submit.click({ timeout: 2_000 });
    await expect(alert).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

test.describe("accessibility (axe-core WCAG 2.1 AA)", () => {
  for (const { name, path } of publicPages) {
    test(`${name} has no critical a11y violations`, async ({ page }) => {
      await open(page, path);
      await expectNoSeriousViolations(page, name);
    });
  }

  for (const { name, path } of darkModePages) {
    test(`${name} has no critical a11y violations in dark mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: "dark" });
      await open(page, path);
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      await expectNoSeriousViolations(page, `${name} (dark)`);
    });
  }

  test("login validation state has no critical a11y violations", async ({ page }) => {
    await open(page, "/login");
    await submitEmpty(page, page.getByRole("button", { name: /sign in/i }));
    await expectNoSeriousViolations(page, "login validation state");
  });

  test("register validation state has no critical a11y violations", async ({ page }) => {
    await open(page, "/register");
    await submitEmpty(page, page.getByRole("button", { name: /create account/i }));
    await expectNoSeriousViolations(page, "register validation state");
  });
});

registerKeyboardA11yChecks();

test.describe("posting form keeps the focused field in view (WCAG 2.4.11)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("no field reached with Tab hides behind the sticky Back/Next bar", async ({
    context,
    page,
  }) => {
    test.setTimeout(120_000);
    const member = await registerVerifiedMember("focusview");
    const session = await browserSessionCookies(readTestCopy(), member);
    await context.addCookies(session.cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));

    await page.goto("/post/create-listing");
    const bar = page.locator("[data-post-action-bar]");
    const start = page.getByRole("button", { name: /Start Posting|Use Your Free Post/i });
    await expect(bar.or(start).first()).toBeVisible({ timeout: 30_000 });
    if (await start.isVisible()) await start.click();
    await expect(bar).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator("h1").first().click();
    const obscured: string[] = [];
    let checked = 0;
    for (let stop = 0; stop < 60; stop++) {
      await page.keyboard.press("Tab");
      const field = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement | null;
        const actionBar = document.querySelector("[data-post-action-bar]");
        if (!element || element === document.body || !actionBar || actionBar.contains(element))
          return null;
        const box = element.getBoundingClientRect();
        if (box.height === 0 || box.width === 0) return null;
        // The part of the field the bar covers (zero once the bar has moved
        // past it, e.g. for footer links below the form).
        const bar = actionBar.getBoundingClientRect();
        return {
          name: (element.getAttribute("aria-label") || element.id || element.tagName).slice(0, 40),
          hiddenBelowBar: Math.max(
            0,
            Math.min(box.bottom, bar.bottom) - Math.max(box.top, bar.top)
          ),
        };
      });
      if (!field) continue;
      checked++;
      if (field.hiddenBelowBar > 1) obscured.push(`${field.name} (${field.hiddenBelowBar}px)`);
    }
    expect(checked).toBeGreaterThan(5);
    expect(obscured).toEqual([]);
  });
});

test.describe("social media sharing question", () => {
  test("the My posts sharing control has no serious a11y violations", async ({ context, page }) => {
    test.setTimeout(120_000);
    const member = await registerVerifiedMember("sharecheck");
    const session = await browserSessionCookies(readTestCopy(), member);
    await context.addCookies(session.cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));
    await page.goto("/dashboard");
    const ref = member.id.slice(0, 8);
    const submitted = await submitBusiness(
      page,
      `Sharing Check Studio ${ref}`,
      `share-a11y-${ref}`
    );
    expect(submitted.status).toBe(200);

    await page.goto("/dashboard/listings");
    await page.getByRole("tab", { name: /In review/ }).click();
    await page
      .getByRole("button", { name: /^Change social media sharing for/ })
      .first()
      .click();
    const question = page.getByRole("group", { name: "Share this post on our social media?" });
    await expect(question).toBeVisible();
    await expect(question.getByRole("radio")).toHaveCount(2);
    // Only the sharing control: the rest of My posts is not part of this change.
    await expectNoSeriousViolations(page, "My posts sharing control", "[data-social-share-line]");
  });
});
